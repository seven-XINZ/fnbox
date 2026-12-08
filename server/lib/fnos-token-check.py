#!/usr/bin/env python3
# fnOS 令牌校验兜底：部分 fnOS 版本的 /usr/trim/bin/check_token 在
# libntoken.so ABI 更新后会报 undefined symbol，但 C 接口本身仍然可用。
# 这里直接通过 ctypes 调用 tokensrv_query2，不接触用户密码，也不落盘令牌。
import base64
import ctypes
import json
import os
import sys


def emit(payload, code=0):
    print(json.dumps(payload, ensure_ascii=False))
    raise SystemExit(code)


def main():
    token = sys.stdin.read().strip()
    if len(token) != 44:
        emit({"ok": False, "error": "token length"}, 2)
    try:
        raw = base64.b64decode(token, validate=True)
    except Exception:
        emit({"ok": False, "error": "token base64"}, 2)
    if len(raw) != 32:
        emit({"ok": False, "error": "token bytes"}, 2)

    lib_path = os.environ.get("FNBOX_NTOKEN_LIB", "/usr/trim/lib/libntoken.so")
    try:
        lib = ctypes.CDLL(lib_path)
    except Exception as e:
        emit({"ok": False, "error": "load: %s" % e}, 3)

    try:
        lib.tokensrv_connect.restype = ctypes.c_void_p
        lib.tokensrv_query1.argtypes = [
            ctypes.c_void_p,
            ctypes.POINTER(ctypes.c_ubyte),
            ctypes.POINTER(ctypes.c_uint),
            ctypes.POINTER(ctypes.c_ulong),
        ]
        lib.tokensrv_query1.restype = ctypes.c_int
        lib.tokensrv_query2.argtypes = [
            ctypes.c_void_p,
            ctypes.POINTER(ctypes.c_ubyte),
            ctypes.POINTER(ctypes.c_uint),
            ctypes.POINTER(ctypes.c_ulong),
            ctypes.c_char_p,
        ]
        lib.tokensrv_query2.restype = ctypes.c_int
        lib.tokensrv_close.argtypes = [ctypes.c_void_p]
    except Exception as e:
        emit({"ok": False, "error": "symbols: %s" % e}, 3)

    conn = lib.tokensrv_connect()
    if not conn:
        emit({"ok": False, "error": "connect"}, 4)

    tok = (ctypes.c_ubyte * len(raw))(*raw)
    uid = ctypes.c_uint(0)
    admin = ctypes.c_ulong(0)
    name = ctypes.create_string_buffer(256)
    try:
        rc = lib.tokensrv_query2(conn, tok, ctypes.byref(uid), ctypes.byref(admin), name)
        if rc != 0:
            rc = lib.tokensrv_query1(conn, tok, ctypes.byref(uid), ctypes.byref(admin))
        if rc != 0:
            emit({"ok": False, "error": "invalid token"}, 5)
        username = name.value.decode("utf-8", "replace").strip()
        emit({
            "ok": True,
            "uid": int(uid.value),
            "admin": bool(admin.value),
            "username": username,
        })
    finally:
        try:
            lib.tokensrv_close(conn)
        except Exception:
            pass


if __name__ == "__main__":
    main()
