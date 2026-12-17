#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <cstdio>
#include <string>
#include <vector>

// The helper alone owns the unnamed, non-inheritable job. Its death closes the job too.
struct Handle {
    HANDLE value = nullptr;
    explicit Handle(HANDLE h = nullptr) : value(h) {}
    ~Handle() { if (value && value != INVALID_HANDLE_VALUE) CloseHandle(value); }
    Handle(const Handle&) = delete;
    Handle& operator=(const Handle&) = delete;
    void close() { if (value) CloseHandle(value); value = nullptr; }
};

static int failure(const char* operation) {
    std::fprintf(stderr, "%s: %lu\n", operation, GetLastError());
    return 1;
}

static bool stopped(HANDLE parent, HANDLE control) {
    DWORD available = 0;
    return WaitForSingleObject(parent, 0) != WAIT_TIMEOUT ||
        !PeekNamedPipe(control, nullptr, 0, nullptr, &available, nullptr) || available != 0;
}

static bool emptyJob(HANDLE job) {
    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION info{};
    return QueryInformationJobObject(job, JobObjectBasicAccountingInformation, &info, sizeof(info), nullptr) && info.ActiveProcesses == 0;
}

int wmain(int argc, wchar_t** argv) {
    if (argc != 5) return 1;
    Handle parent(OpenProcess(SYNCHRONIZE, FALSE, wcstoul(argv[1], nullptr, 10)));
    if (!parent.value) return failure("OpenProcess(parent)");
    HANDLE control = GetStdHandle(STD_INPUT_HANDLE);
    // One JSON request, then the same pipe represents the lifetime of the Main call.
    std::string request;
    char byte = 0;
    DWORD read;
    while (ReadFile(control, &byte, 1, &read, nullptr) && read == 1 && byte != '\n') {
        if (request.size() >= 1024 * 1024) return 1;
        request += byte;
    }
    if (request.empty() || byte != '\n' || stopped(parent.value, control)) return 2;

    Handle job(CreateJobObjectW(nullptr, nullptr));
    if (!job.value) return failure("CreateJobObject");
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!SetInformationJobObject(job.value, JobObjectExtendedLimitInformation, &limits, sizeof(limits))) return failure("SetInformationJobObject");

    SECURITY_ATTRIBUTES inherit{sizeof(inherit), nullptr, TRUE};
    Handle input, writer, output, errors;
    if (!CreatePipe(&input.value, &writer.value, &inherit, 0) ||
        !SetHandleInformation(writer.value, HANDLE_FLAG_INHERIT, 0) ||
        !DuplicateHandle(GetCurrentProcess(), GetStdHandle(STD_OUTPUT_HANDLE), GetCurrentProcess(), &output.value, 0, TRUE, DUPLICATE_SAME_ACCESS) ||
        !DuplicateHandle(GetCurrentProcess(), GetStdHandle(STD_ERROR_HANDLE), GetCurrentProcess(), &errors.value, 0, TRUE, DUPLICATE_SAME_ACCESS)) return failure("worker pipes");

    SIZE_T bytes = 0;
    InitializeProcThreadAttributeList(nullptr, 2, 0, &bytes);
    if (!bytes) return failure("attribute size");
    std::vector<unsigned char> storage(bytes);
    auto attributes = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(storage.data());
    if (!InitializeProcThreadAttributeList(attributes, 2, 0, &bytes)) return failure("attributes");
    HANDLE handles[] = {input.value, output.value, errors.value};
    bool configured = UpdateProcThreadAttribute(attributes, 0, PROC_THREAD_ATTRIBUTE_JOB_LIST, &job.value, sizeof(HANDLE), nullptr, nullptr) &&
        UpdateProcThreadAttribute(attributes, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, handles, sizeof(handles), nullptr, nullptr);
    STARTUPINFOEXW startup{};
    startup.StartupInfo.cb = sizeof(startup);
    startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    startup.StartupInfo.hStdInput = input.value;
    startup.StartupInfo.hStdOutput = output.value;
    startup.StartupInfo.hStdError = errors.value;
    startup.lpAttributeList = attributes;
    PROCESS_INFORMATION process{};
    std::wstring command = L"\"" + std::wstring(argv[2]) + L"\" \"" + argv[3] + L"\"";
    BOOL created = configured && !stopped(parent.value, control) && CreateProcessW(argv[2], command.data(), nullptr, nullptr, TRUE,
        EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW, nullptr, argv[4], &startup.StartupInfo, &process);
    DWORD createError = GetLastError();
    DeleteProcThreadAttributeList(attributes);
    if (!created) { SetLastError(createError); return failure("CreateProcess in job"); }
    Handle worker(process.hProcess), thread(process.hThread);
    input.close(); output.close(); errors.close();
    BOOL member = FALSE;
    if (!IsProcessInJob(worker.value, job.value, &member) || !member) return failure("worker job membership");
    request += '\n';
    DWORD written = 0;
    if (!WriteFile(writer.value, request.data(), static_cast<DWORD>(request.size()), &written, nullptr) || written != request.size()) return failure("worker request");
    writer.close();

    for (;;) {
        if (stopped(parent.value, control)) {
            if (!TerminateJobObject(job.value, 2)) return failure("TerminateJobObject");
            for (int attempt = 0; attempt < 200; ++attempt) {
                if (emptyJob(job.value)) return 2;
                Sleep(25);
            }
            return 1;
        }
        // The command is complete only when the entire job is empty, including detached descendants.
        if (WaitForSingleObject(worker.value, 0) == WAIT_OBJECT_0 && emptyJob(job.value)) {
            DWORD code = 1;
            if (!GetExitCodeProcess(worker.value, &code)) return failure("worker exit code");
            return code == 0 ? 0 : 1;
        }
        Sleep(25);
    }
}
