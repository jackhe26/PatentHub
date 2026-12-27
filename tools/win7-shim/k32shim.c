/*
 * k32shim.dll - Windows 8+ kernel32 API shims for running Electron 26
 * (Chromium 116) on Windows 7 SP1 x64.
 *
 * Design rule: ALWAYS forward to the real API when the OS provides it, so this
 * DLL is a pure pass-through on Windows 8.1/10/11 and only emulates on Win7.
 * That keeps one patched binary safe on every supported OS.
 *
 * Build (w64devkit):
 *   gcc -shared -O2 -static-libgcc -Wl,--kill-at -o k32shim.dll k32shim.c k32shim.def -lkernel32
 */
#include <windows.h>

typedef DWORD (WINAPI *PFN_DiscardVirtualMemory)(PVOID, SIZE_T);
typedef BOOL(WINAPI *PFN_PrefetchVirtualMemory)(HANDLE, ULONG_PTR, PVOID, ULONG);
typedef LONG(WINAPI *PFN_GetPackageFamilyName)(HANDLE, UINT32 *, PWSTR);
typedef BOOL(WINAPI *PFN_SetProcessMitigationPolicy)(int, PVOID, SIZE_T);
typedef BOOL(WINAPI *PFN_GetProcessMitigationPolicy)(HANDLE, int, PVOID, SIZE_T);
typedef BOOL(WINAPI *PFN_SetDefaultDllDirectories)(DWORD);
typedef BOOL(WINAPI *PFN_SetProcessInformation)(HANDLE, int, PVOID, DWORD);
typedef BOOL(WINAPI *PFN_SetThreadInformation)(HANDLE, int, PVOID, DWORD);

static HMODULE g_k32;

#ifdef SHIM_LOG
/* Diagnostic build only: append call traces to %TEMP%\k32shim.log. */
static void shlog(const char *s)
{
    char path[MAX_PATH];
    DWORD n = GetTempPathA(MAX_PATH, path);
    if (!n || n + 16 >= MAX_PATH)
        return;
    lstrcatA(path, "k32shim.log");
    HANDLE h = CreateFileA(path, FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE,
                           NULL, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (h == INVALID_HANDLE_VALUE)
        return;
    DWORD w;
    WriteFile(h, s, (DWORD)lstrlenA(s), &w, NULL);
    WriteFile(h, "\r\n", 2, &w, NULL);
    CloseHandle(h);
}
#define LOG(x) shlog(x)
#else
#define LOG(x) ((void)0)
#endif

/* No CRT: provide the DLL entry point ourselves. */
BOOL WINAPI DllMain(HINSTANCE hinstDLL, DWORD fdwReason, LPVOID lpvReserved)
{
    (void)hinstDLL;
    (void)lpvReserved;
    if (fdwReason == DLL_PROCESS_ATTACH)
        LOG("k32shim: LOADED");
    return TRUE;
}


static void *resolve(const char *name)
{
    if (!g_k32)
        g_k32 = GetModuleHandleW(L"kernel32.dll");
    if (!g_k32)
        g_k32 = LoadLibraryW(L"kernel32.dll");
    return g_k32 ? (void *)GetProcAddress(g_k32, name) : NULL;
}

/*
 * DiscardVirtualMemory: Win8.1 Update+.
 * Contract: page-aligned range, must be committed and PAGE_READWRITE, contents
 * become zero-filled on next access while the memory stays committed.
 * V8/PartitionAlloc rely on the zero-fill, so decommit+recommit is used instead
 * of a plain no-op.
 */
DWORD WINAPI DiscardVirtualMemory(PVOID VirtualAddress, SIZE_T Size)
{
    static PFN_DiscardVirtualMemory real;
    LOG("DiscardVirtualMemory");
    if (!real)
        real = (PFN_DiscardVirtualMemory)resolve("DiscardVirtualMemory");
    if (real)
        return real(VirtualAddress, Size);

    if (!VirtualFree(VirtualAddress, Size, MEM_DECOMMIT))
        return GetLastError();
    if (!VirtualAlloc(VirtualAddress, Size, MEM_COMMIT, PAGE_READWRITE))
        return GetLastError();
    return ERROR_SUCCESS;
}

/* PrefetchVirtualMemory: Win8+. Pure performance hint -> safe no-op. */
BOOL WINAPI PrefetchVirtualMemory(HANDLE hProcess, ULONG_PTR NumberOfEntries,
                                  PWIN32_MEMORY_RANGE_ENTRY VirtualAddresses, ULONG Flags)
{
    static PFN_PrefetchVirtualMemory real;
    LOG("PrefetchVirtualMemory");
    if (!real)
        real = (PFN_PrefetchVirtualMemory)resolve("PrefetchVirtualMemory");
    if (real)
        return real(hProcess, NumberOfEntries, VirtualAddresses, Flags);
    (void)hProcess;
    (void)NumberOfEntries;
    (void)VirtualAddresses;
    (void)Flags;
    return TRUE;
}

/* GetPackageFamilyName: Win8+. On Win7 nothing is packaged. */
LONG WINAPI GetPackageFamilyName(HANDLE hProcess, UINT32 *packageFamilyNameLength,
                                 PWSTR packageFamilyName)
{
    static PFN_GetPackageFamilyName real;
    LOG("GetPackageFamilyName");
    if (!real)
        real = (PFN_GetPackageFamilyName)resolve("GetPackageFamilyName");
    if (real)
        return real(hProcess, packageFamilyNameLength, packageFamilyName);
    (void)hProcess;
    (void)packageFamilyName;
    if (packageFamilyNameLength)
        *packageFamilyNameLength = 0;
    return APPMODEL_ERROR_NO_PACKAGE; /* 15700 */
}

/* SetDefaultDllDirectories: Win8+ (Win7 has it only with KB2533623).
 * Must report failure when the OS really lacks it: pretending success makes the
 * caller assume LOAD_LIBRARY_SEARCH_* semantics that Win7 cannot honour. */
BOOL WINAPI SetDefaultDllDirectories(DWORD DirectoryFlags)
{
    static PFN_SetDefaultDllDirectories real;
    LOG("SetDefaultDllDirectories");
    if (!real)
        real = (PFN_SetDefaultDllDirectories)resolve("SetDefaultDllDirectories");
    if (real)
        return real(DirectoryFlags);
    (void)DirectoryFlags;
    SetLastError(ERROR_INVALID_PARAMETER);
    return FALSE;
}

/* Process/thread information classes: Win8+. Unsupported -> caller degrades. */
BOOL WINAPI SetProcessMitigationPolicy(PROCESS_MITIGATION_POLICY MitigationPolicy,
                                       PVOID MitigationPolicyInfo, SIZE_T BufferLength)
{
    static PFN_SetProcessMitigationPolicy real;
    LOG("SetProcessMitigationPolicy");
    if (!real)
        real = (PFN_SetProcessMitigationPolicy)resolve("SetProcessMitigationPolicy");
    if (real)
        return real(MitigationPolicy, MitigationPolicyInfo, BufferLength);
    (void)MitigationPolicy;
    (void)MitigationPolicyInfo;
    (void)BufferLength;
    SetLastError(ERROR_INVALID_PARAMETER);
    return FALSE;
}

BOOL WINAPI GetProcessMitigationPolicy(HANDLE hProcess, PROCESS_MITIGATION_POLICY MitigationPolicy,
                                       PVOID MitigationPolicyInfo, SIZE_T BufferLength)
{
    static PFN_GetProcessMitigationPolicy real;
    LOG("GetProcessMitigationPolicy");
    if (!real)
        real = (PFN_GetProcessMitigationPolicy)resolve("GetProcessMitigationPolicy");
    if (real)
        return real(hProcess, MitigationPolicy, MitigationPolicyInfo, BufferLength);
    (void)hProcess;
    (void)MitigationPolicy;
    (void)MitigationPolicyInfo;
    (void)BufferLength;
    SetLastError(ERROR_INVALID_PARAMETER);
    return FALSE;
}

BOOL WINAPI SetProcessInformation(HANDLE hProcess, PROCESS_INFORMATION_CLASS ProcessInformationClass,
                                  LPVOID ProcessInformation, DWORD ProcessInformationSize)
{
    static PFN_SetProcessInformation real;
    LOG("SetProcessInformation");
    if (!real)
        real = (PFN_SetProcessInformation)resolve("SetProcessInformation");
    if (real)
        return real(hProcess, ProcessInformationClass, ProcessInformation, ProcessInformationSize);
    (void)hProcess;
    (void)ProcessInformationClass;
    (void)ProcessInformation;
    (void)ProcessInformationSize;
    SetLastError(ERROR_INVALID_PARAMETER);
    return FALSE;
}

BOOL WINAPI SetThreadInformation(HANDLE hThread, THREAD_INFORMATION_CLASS ThreadInformationClass,
                                 LPVOID ThreadInformation, DWORD ThreadInformationSize)
{
    static PFN_SetThreadInformation real;
    LOG("SetThreadInformation");
    if (!real)
        real = (PFN_SetThreadInformation)resolve("SetThreadInformation");
    if (real)
        return real(hThread, ThreadInformationClass, ThreadInformation, ThreadInformationSize);
    (void)hThread;
    (void)ThreadInformationClass;
    (void)ThreadInformation;
    (void)ThreadInformationSize;
    SetLastError(ERROR_INVALID_PARAMETER);
    return FALSE;
}
