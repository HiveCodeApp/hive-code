/**
 * Python 3 (stdlib only) probe that proves each GPU can really hold memory:
 * it copies a known 4 KiB pattern host -> device -> host through the vendor
 * driver library and compares the result.
 *
 * Usage: `python -I -c <driverCheck> cuda|rocm`. The argument must come from a
 * trusted caller. Stdout is a JSON array of `{ name, ok }`, one per card in
 * device-ordinal order, or `[]` when the result is unknown.
 *
 * Each step runs with a deadline. A failed operation can indicate temporary
 * pressure. Unreadable names are omitted, so the caller matches by name and
 * rejects ambiguous groups. Windows only searches System32.
 */
export const driverCheck = String.raw`
import ctypes, json, sys

DATA = bytes(range(256)) * 16
SIZE = ctypes.c_size_t(len(DATA))
WIN = sys.platform == "win32"
LIBS = {
    "cuda": ["nvcuda.dll"] if WIN else ["libcuda.so.1"],
    "rocm": ["amdhip64_6.dll", "amdhip64.dll"] if WIN else ["libamdhip64.so", "/opt/rocm/lib/libamdhip64.so"],
}


def load(names):
    for name in names:
        try:
            if WIN:
                # 0x800 = LOAD_LIBRARY_SEARCH_SYSTEM32; WinDLL because 32-bit CUDA is stdcall.
                return ctypes.WinDLL(name, winmode=0x800)
            return ctypes.CDLL(name)
        except OSError:
            pass
    return None


def device(get, get_name, index):
    dev = ctypes.c_int()
    buf = ctypes.create_string_buffer(256)
    if get(ctypes.byref(dev), index) or get_name(buf, 256, dev):
        return None, None
    return dev, buf.value.decode("utf-8", "replace").strip()


def roundtrip(to_device, to_host):
    src = ctypes.create_string_buffer(DATA, len(DATA))
    dst = ctypes.create_string_buffer(len(DATA))
    return to_device(src) == 0 and to_host(dst) == 0 and dst.raw == DATA


def cuda(lib, index):
    dev, name = device(lib.cuDeviceGet, lib.cuDeviceGetName, index)
    if not name:
        return None
    ctx, ptr, ok = ctypes.c_void_p(), ctypes.c_uint64(), False
    if lib.cuCtxCreate_v2(ctypes.byref(ctx), 0, dev) == 0:
        try:
            if lib.cuMemAlloc_v2(ctypes.byref(ptr), SIZE) == 0:
                try:
                    ok = roundtrip(
                        lambda src: lib.cuMemcpyHtoD_v2(ptr, src, SIZE),
                        lambda dst: lib.cuMemcpyDtoH_v2(dst, ptr, SIZE),
                    )
                finally:
                    lib.cuMemFree_v2(ptr)
        finally:
            lib.cuCtxDestroy_v2(ctx)
    return {"name": name, "ok": ok}


def rocm(lib, index):
    dev, name = device(lib.hipDeviceGet, lib.hipDeviceGetName, index)
    if not name:
        return None
    # HIP keeps one primary context per device; process exit releases it.
    ptr, ok = ctypes.c_void_p(), False
    if lib.hipSetDevice(index) == 0 and lib.hipMalloc(ctypes.byref(ptr), SIZE) == 0:
        try:
            ok = roundtrip(
                lambda src: lib.hipMemcpyHtoD(ptr, src, SIZE),
                lambda dst: lib.hipMemcpyDtoH(dst, ptr, SIZE),
            )
        finally:
            lib.hipFree(ptr)
    return {"name": name, "ok": ok}


def main():
    api = sys.argv[1]
    lib = load(LIBS[api])
    if lib is None:
        return []
    init, get_count, check = (
        (lib.cuInit, lib.cuDeviceGetCount, cuda)
        if api == "cuda"
        else (lib.hipInit, lib.hipGetDeviceCount, rocm)
    )
    count = ctypes.c_int()
    if init(0) or get_count(ctypes.byref(count)):
        return []
    cards = [check(lib, index) for index in range(min(count.value, 16))]
    return [card for card in cards if card]


try:
    result = main()
except Exception:
    result = []
print(json.dumps(result))
`;
