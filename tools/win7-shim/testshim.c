/*
 * testshim.c - host-side smoke test for k32shim.dll / uenvshim.dll.
 * Loads the DLLs dynamically and calls every export. On Windows 8+ all calls
 * should forward to the real API; on Windows 7 the emulation paths run.
 *
 * Build: gcc -O2 -o testshim.exe testshim.c
 */
#include <windows.h>
#include <stdio.h>

typedef DWORD (WINAPI *pDiscard)(PVOID, SIZE_T);
typedef BOOL (WINAPI *pPrefetch)(HANDLE, ULONG_PTR, PVOID, ULONG);
typedef LONG (WINAPI *pPkgFamily)(HANDLE, UINT32 *, PWSTR);
typedef BOOL (WINAPI *pSetDefDirs)(DWORD);
typedef BOOL (WINAPI *pSetMit)(int, PVOID, SIZE_T);
typedef BOOL (WINAPI *pGetMit)(HANDLE, int, PVOID, SIZE_T);
typedef BOOL (WINAPI *pSetProcInfo)(HANDLE, int, PVOID, DWORD);
typedef BOOL (WINAPI *pSetThreadInfo)(HANDLE, int, PVOID, DWORD);
typedef HRESULT (WINAPI *pCreateAC)(PCWSTR, PCWSTR, PCWSTR, PVOID, DWORD, PSID *);
typedef HRESULT (WINAPI *pDeriveAC)(PCWSTR, PSID *);

int main(void)
{
    HMODULE k32 = LoadLibraryA("k32shim.dll");
    HMODULE uenv = LoadLibraryA("uenvshim.dll");
    if (!k32 || !uenv) {
        printf("LoadLibrary failed: k32=%p uenv=%p err=%lu\n", k32, uenv, GetLastError());
        return 1;
    }
    printf("k32shim loaded at %p, uenvshim at %p\n", k32, uenv);

    /* DiscardVirtualMemory on a real committed page */
    void *mem = VirtualAlloc(NULL, 64 * 1024, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
    if (mem) {
        *(volatile char *)mem = 0x5A;
        pDiscard d = (pDiscard)GetProcAddress(k32, "DiscardVirtualMemory");
        DWORD rc = d ? d(mem, 64 * 1024) : 0xDEAD;
        printf("DiscardVirtualMemory -> %lu (0=OK), byte after=%d (expect 0)\n", rc, mem ? *(volatile char *)mem : -1);
    } else {
        printf("VirtualAlloc failed: %lu\n", GetLastError());
    }

    pPrefetch pf = (pPrefetch)GetProcAddress(k32, "PrefetchVirtualMemory");
    printf("PrefetchVirtualMemory -> %d\n", pf ? pf(GetCurrentProcess(), 0, NULL, 0) : -1);

    UINT32 len = 0;
    pPkgFamily gf = (pPkgFamily)GetProcAddress(k32, "GetPackageFamilyName");
    printf("GetPackageFamilyName -> %ld (15700 = unpackaged)\n", gf ? gf(GetCurrentProcess(), &len, NULL) : -1);

    pSetDefDirs sd = (pSetDefDirs)GetProcAddress(k32, "SetDefaultDllDirectories");
    printf("SetDefaultDllDirectories -> %d\n", sd ? sd(0x00000800 /* USER_DIRECTORY */) : -1);

    char buf[64] = {0};
    pSetMit sm = (pSetMit)GetProcAddress(k32, "SetProcessMitigationPolicy");
    printf("SetProcessMitigationPolicy -> %d (err=%lu)\n", sm ? sm(0 /* DEP */, buf, 8) : -1, GetLastError());

    pGetMit gm = (pGetMit)GetProcAddress(k32, "GetProcessMitigationPolicy");
    printf("GetProcessMitigationPolicy -> %d (err=%lu)\n", gm ? gm(GetCurrentProcess(), 0, buf, 8) : -1, GetLastError());

    pSetProcInfo sp = (pSetProcInfo)GetProcAddress(k32, "SetProcessInformation");
    printf("SetProcessInformation -> %d (err=%lu)\n", sp ? sp(GetCurrentProcess(), 0, buf, 8) : -1, GetLastError());

    pSetThreadInfo st = (pSetThreadInfo)GetProcAddress(k32, "SetThreadInformation");
    printf("SetThreadInformation -> %d (err=%lu)\n", st ? st(GetCurrentThread(), 0, buf, 8) : -1, GetLastError());

    PSID sid = NULL;
    pCreateAC ca = (pCreateAC)GetProcAddress(uenv, "CreateAppContainerProfile");
    printf("CreateAppContainerProfile -> 0x%08lX (0x80070032 = NOT_SUPPORTED)\n",
           (unsigned long)(ca ? ca(L"patenthub.test", L"test", L"test", NULL, 0, &sid) : 0xDEAD));

    pDeriveAC da = (pDeriveAC)GetProcAddress(uenv, "DeriveAppContainerSidFromAppContainerName");
    printf("DeriveAppContainerSidFromAppContainerName -> 0x%08lX\n",
           (unsigned long)(da ? da(L"patenthub.test", &sid) : 0xDEAD));

    return 0;
}
