/*
 * api-ms-win-core-synch-l1-2-0.dll - Windows 8 synchronization API set shim
 * for Windows 7 SP1 x64.
 *
 * Windows 7 lacks this API set, so any native module that imports it (libsql,
 * @napi-rs/canvas, newer Rust-built .node files) fails to load with
 * "The specified module could not be found".
 *
 * Implementation: one SRWLOCK + CONDITION_VARIABLE per address bucket. The
 * WaitOnAddress contract allows spurious wakeups, and callers always re-check
 * the value, so a bucketed implementation is correct (64 buckets keep the
 * false-wakeup rate low).
 *
 * Build (w64devkit):
 *   gcc -shared -O2 -nostdlib -Wno-attributes -Wl,--kill-at -Wl,-e,DllMain \
 *       -o api-ms-win-core-synch-l1-2-0.dll synchshim.c synchshim.def -lkernel32
 */
#include <windows.h>

#define NBUCKETS 64

typedef struct {
    SRWLOCK lock;
    CONDITION_VARIABLE cv;
} BUCKET;

/* BSS is zero-filled and SRWLOCK_INIT / CONDITION_VARIABLE_INIT are both zero,
 * so no explicit initialization is required. */
static BUCKET g_buckets[NBUCKETS];

BOOL WINAPI DllMain(HINSTANCE hinstDLL, DWORD fdwReason, LPVOID lpvReserved)
{
    (void)hinstDLL;
    (void)fdwReason;
    (void)lpvReserved;
    return TRUE;
}

static BUCKET *bucket_for(volatile void *address)
{
    uintptr_t h = (uintptr_t)address;
    h >>= 2;
    h ^= h >> 7;
    return &g_buckets[h & (NBUCKETS - 1)];
}

static int bytes_equal(volatile void *a, void *b, SIZE_T n)
{
    const volatile unsigned char *x = (const volatile unsigned char *)a;
    const unsigned char *y = (const unsigned char *)b;
    SIZE_T i;
    for (i = 0; i < n; i++)
        if (x[i] != y[i])
            return 0;
    return 1;
}

BOOL WINAPI WaitOnAddress(volatile VOID *Address, PVOID CompareAddress,
                          SIZE_T AddressSize, DWORD dwMilliseconds)
{
    BUCKET *b;
    BOOL ok;
    DWORD err;

    if (!Address || !CompareAddress ||
        (AddressSize != 1 && AddressSize != 2 && AddressSize != 4 && AddressSize != 8)) {
        SetLastError(ERROR_INVALID_PARAMETER);
        return FALSE;
    }

    b = bucket_for(Address);
    AcquireSRWLockExclusive(&b->lock);

    if (!bytes_equal(Address, CompareAddress, AddressSize)) {
        ReleaseSRWLockExclusive(&b->lock);
        SetLastError(ERROR_SUCCESS);
        return TRUE; /* value already changed: no wait needed */
    }

    ok = SleepConditionVariableSRW(&b->cv, &b->lock, dwMilliseconds, 0);
    err = ok ? ERROR_SUCCESS : GetLastError();
    ReleaseSRWLockExclusive(&b->lock);

    if (!ok) {
        SetLastError(err);
        return FALSE;
    }
    SetLastError(ERROR_SUCCESS);
    return TRUE;
}

VOID WINAPI WakeByAddressSingle(PVOID Address)
{
    BUCKET *b;
    if (!Address)
        return;
    b = bucket_for(Address);
    AcquireSRWLockExclusive(&b->lock);
    WakeConditionVariable(&b->cv);
    ReleaseSRWLockExclusive(&b->lock);
}

VOID WINAPI WakeByAddressAll(PVOID Address)
{
    BUCKET *b;
    if (!Address)
        return;
    b = bucket_for(Address);
    AcquireSRWLockExclusive(&b->lock);
    WakeAllConditionVariable(&b->cv);
    ReleaseSRWLockExclusive(&b->lock);
}
