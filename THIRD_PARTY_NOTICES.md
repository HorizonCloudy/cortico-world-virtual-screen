# 第三方声明

## 运行时依赖

### koffi

- 版本：koffi 3.5.1（`^3.3.1`），调用 Win32 API（user32 / gdi32 / kernel32 / dwmapi）的 FFI。
- 许可：MIT
- 版权：Copyright (C) 2026 Niels Martignène <niels.martignene@protonmail.com>
- 项目：https://koffi.dev/

```
MIT License

Copyright (C) 2026  Niels Martignène <niels.martignene@protonmail.com>

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

### jpeg-js

- 版本：jpeg-js 0.4.4（`^0.4.4`），截图的 JPEG 编码。
- 许可：BSD-3-Clause
- 版权：Copyright (c) 2014, Eugene Ware（另有贡献者版权，见包内 LICENSE）
- 项目：https://github.com/jpeg-js/jpeg-js

```
Copyright (c) 2014, Eugene Ware
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.
3. Neither the name of the copyright holder nor the names of its contributors
   may be used to endorse or promote products derived from this software without
   specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES ARE DISCLAIMED. IN NO EVENT SHALL THE
COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT,
INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES ARISING IN ANY WAY OUT
OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

（完整许可全文以 `node_modules/jpeg-js/LICENSE` 为准。）

## 参考实现出处（MIT）

本包的 Win32 调用模式与部分纯函数写法参考了 **Pal-AI-Lab/cortico-world-cua**（MIT，Copyright (c) 2026 Phantivia）：
- `src/engine-win32.ts`：koffi 结构体声明（`POINT`/`RECT`/`BITMAPINFOHEADER`/`MOUSEINPUT`/`KEYBDINPUT`/`INPUT`）、`SetProcessDpiAwarenessContext(-4)`、
  `EnumWindows` 回调与 DWM 扩展边框取矩形、`BitBlt`/`GetDIBits` 抓屏、`SendInput` 鼠标键盘与 `GetLastInputInfo` 用户空闲判定；
- `src/engine-child.ts`：让位（`userIdleMs`/`waitIdle`/`markOwn`）与请求-响应消息循环的写法；
- `src/keys.ts`：键名表与组合键解析思路（按本扩展契约改写：逗号分多组、空段报错、`KEY_VKS` 导出）；
- `src/image.ts`：区域平均缩小与 JPEG 编码思路（按本扩展契约改写为输出 RGBA、输出尺寸钳制）。

本包在此按 MIT 要求附上该项目的许可声明：

```
MIT License

Copyright (c) 2026 Phantivia

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

未使用宿主内建 `cortico-world-desktop-pet`（AGPL）的任何代码；仅沿用其与宿主 `pet_cua_*` 对齐的「显示器 1 起编号、输入坐标=最近截图像素」约定。

## 本包的许可

MIT。
