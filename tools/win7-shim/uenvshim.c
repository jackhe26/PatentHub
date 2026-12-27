/*
 * uenvshim.dll - Windows 8+ userenv AppContainer API shims for Win7 SP1 x64.
 *
 * AppContainer does not exist on Windows 7. Chromium's AppContainer-based
 * sandbox path therefore reports "not supported" so the caller degrades.
 * On Windows 8+ the real implementations are used (pure pass-through).
 *
 * Build (w64devkit):
 *   gcc -shared -O2 -static-libgcc -Wl,--kill-at -o uenvshim.dll uenvshim.c uenvshim.def -lkernel32
 */
#include <windows.h>

typedef HRESULT(WINAPI *PFN_CreateAppContainerProfile)(PCWSTR, PCWSTR, PCWSTR, PVOID, DWORD, PSID *);
typedef HRESULT(WINAPI *PFN_DeriveAppContainerSidFromAppContainerName)(PCWSTR, PSID *);

static HMODULE g_uenv;

/* No CRT: provide the DLL entry point ourselves. */
BOOL WINAPI DllMain(HINSTANCE hinstDLL, DWORD fdwReason, LPVOID lpvReserved)
{
    (void)hinstDLL;
    (void)fdwReason;
    (void)lpvReserved;
    return TRUE;
}


static void *resolve(const char *name)
{
    if (!g_uenv)
        g_uenv = GetModuleHandleW(L"userenv.dll");
    if (!g_uenv)
        g_uenv = LoadLibraryW(L"userenv.dll");
    return g_uenv ? (void *)GetProcAddress(g_uenv, name) : NULL;
}

HRESULT WINAPI CreateAppContainerProfile(PCWSTR pszAppContainerName, PCWSTR pszDisplayName,
                                        PCWSTR pszDescription, PVOID pCapabilities,
                                        DWORD dwCapabilityCount, PSID *ppSidAppContainerSid)
{
    static PFN_CreateAppContainerProfile real;
    if (!real)
        real = (PFN_CreateAppContainerProfile)resolve("CreateAppContainerProfile");
    if (real)
        return real(pszAppContainerName, pszDisplayName, pszDescription, pCapabilities,
                    dwCapabilityCount, ppSidAppContainerSid);
    (void)pszAppContainerName;
    (void)pszDisplayName;
    (void)pszDescription;
    (void)pCapabilities;
    (void)dwCapabilityCount;
    if (ppSidAppContainerSid)
        *ppSidAppContainerSid = NULL;
    return HRESULT_FROM_WIN32(ERROR_NOT_SUPPORTED);
}

HRESULT WINAPI DeriveAppContainerSidFromAppContainerName(PCWSTR pszAppContainerName,
                                                         PSID *ppsidAppContainerSid)
{
    static PFN_DeriveAppContainerSidFromAppContainerName real;
    if (!real)
        real = (PFN_DeriveAppContainerSidFromAppContainerName)resolve(
            "DeriveAppContainerSidFromAppContainerName");
    if (real)
        return real(pszAppContainerName, ppsidAppContainerSid);
    (void)pszAppContainerName;
    if (ppsidAppContainerSid)
        *ppsidAppContainerSid = NULL;
    return HRESULT_FROM_WIN32(ERROR_NOT_SUPPORTED);
}
