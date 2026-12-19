# For edge.mjs: a real Edge with a profile of its own on a Windows desktop nobody sees, and the messages a mouse and a
# keyboard send to its window. The person's own pointer, keyboard and browser are not touched.
import ctypes as C, ctypes.wintypes as W, json, sys, time
user, kernel = C.WinDLL('user32', use_last_error=True), C.WinDLL('kernel32', use_last_error=True)
user.SetProcessDpiAwarenessContext.argtypes = [C.c_void_p]
user.SetProcessDpiAwarenessContext(C.c_void_p(-4))
user.CreateDesktopW.restype = C.c_void_p
user.CreateDesktopW.argtypes = [W.LPCWSTR, C.c_void_p, C.c_void_p, W.DWORD, W.DWORD, C.c_void_p]
user.SetThreadDesktop.argtypes = [C.c_void_p]
class Startup(C.Structure):
    _fields_ = [('cb', W.DWORD), ('r', W.LPWSTR), ('desktop', W.LPWSTR), ('title', W.LPWSTR), ('n', W.DWORD * 8), ('show', W.WORD), ('cb2', W.WORD), ('r2', C.c_void_p), ('std', W.HANDLE * 3)]
class Process(C.Structure): _fields_ = [('process', W.HANDLE), ('thread', W.HANDLE), ('pid', W.DWORD), ('tid', W.DWORD)]
EACH = C.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)
BELOW_NORMAL = 0x4000

edge, port, url, profile = sys.argv[1:5]
desktop = user.CreateDesktopW('shelfworn-check', None, None, 0, 0x10000000, None)
assert desktop and user.SetThreadDesktop(desktop), C.get_last_error()
how, made = Startup(), Process()
how.cb, how.desktop = C.sizeof(Startup), 'shelfworn-check'
# It reaches this PC and nothing else. Never give the focus to its address bar (F6): Edge offers there what the person
# has copied, and one click would send it to a search page.
command = f'"{edge}" --user-data-dir="{profile}" --remote-debugging-port={port} --no-first-run --no-default-browser-check --disable-sync --mute-audio --proxy-server=http://127.0.0.1:9 --proxy-bypass-list=127.0.0.1 --lang=en-US --disable-features=CalculateNativeWinOcclusion,msImplicitSignin {url}'
assert kernel.CreateProcessW(None, C.create_unicode_buffer(command), None, None, False, BELOW_NORMAL, None, None, C.byref(how), C.byref(made)), C.get_last_error()
print(json.dumps(made.pid), flush=True)

def rect(h):
    r = W.RECT()
    user.GetWindowRect(h, C.byref(r))
    return [r.left, r.top, r.right, r.bottom]
def window():
    found = []
    def see(h, _):
        name = C.create_unicode_buffer(64)
        user.GetClassNameW(h, name, 64)
        if name.value == 'Chrome_WidgetWin_1' and user.IsWindowVisible(h): found.append(h)
        return True
    user.EnumDesktopWindows(C.c_void_p(desktop), EACH(see), 0)
    return max(found, key=lambda h: (rect(h)[2] - rect(h)[0]) * (rect(h)[3] - rect(h)[1]))
def send(h, *messages):
    for what, a, b in messages:
        user.PostMessageW(h, what, a, b)
        time.sleep(0.07)

for line in sys.stdin:
    do, *a = json.loads(line)
    said = None
    if do == 'key': send(window(), (0x100, a[0], 1), (0x101, a[0], 0xC0000001))
    elif do == 'click': # from the window's corner, in the screen's pixels
        at = (a[1] << 16) | (a[0] & 0xFFFF)
        send(window(), (0x200, 0, at), (0x201, 1, at), (0x202, 0, at))
    elif do == 'screens':
        said = []
        monitor = C.WINFUNCTYPE(W.BOOL, W.HMONITOR, W.HDC, C.POINTER(W.RECT), W.LPARAM)
        def see(_, __, r, ___):
            said.append([r[0].left, r[0].top, r[0].right, r[0].bottom])
            return True
        user.EnumDisplayMonitors(None, None, monitor(see), 0)
    elif do == 'place': user.SetWindowPos(window(), None, *a, 0x14)
    elif do == 'quit': break
    print(json.dumps(said), flush=True)
