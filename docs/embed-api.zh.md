# iframe 嵌入 API

本项目支持通过 iframe 嵌入到任何 Web 应用中。推荐架构是：**父系统负责鉴权、下载文件和上传保存结果；iframe 只负责文档编辑**。Token、Cookie、业务接口都留在父系统内，编辑器不需要知道授权细节。

项目内置了完整示例页面 `/embed-demo.html`，包含保存时的 sha256 哈希日志，方便调试。

---

## 嵌入编辑器

```html
<iframe
  id="documentEditor"
  src="https://your-deployment/editor?embed=1"
  style="width: 100%; height: 720px; border: 0"
></iframe>
```

> 编辑器位于 `/editor`，首页 `/` 是纯静态落地页。旧链接 `/?embed=1`、`/?src=`、`/?file=`、`/?new=` 仍然有效——`/` 会带同样的参数跳转到 `/editor`。

控制命令只接受直接父窗口发送的消息。未设置 `embedOrigin` 时，首次接受的父窗口命令会
固定本次编辑器页面的来源，之后来自其他来源的命令会被忽略。
如需从启动时就限制只接受指定来源的消息，增加 `embedOrigin`：

```html
<iframe
  id="documentEditor"
  src="https://your-deployment/editor?embed=1&embedOrigin=https://your-system.example.com"
></iframe>
```

---

## 发送命令

建议每条命令带上 `id`，便于匹配响应：

```js
const iframe = document.getElementById('documentEditor');
const editorOrigin = 'https://your-deployment';

function sendEditorCommand(type, payload = {}) {
  const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  iframe.contentWindow.postMessage({ id, type, payload }, editorOrigin);
  return id;
}

window.addEventListener('message', (event) => {
  if (event.origin !== editorOrigin) return;
  const { id, type, payload } = event.data || {};
  if (!type?.startsWith('document:')) return;

  switch (type) {
    case 'document:ready':
      console.log('编辑器已就绪');
      break;
    case 'document:opened':
      console.log('文档已打开', id, payload);
      break;
    case 'document:saved':
      console.log('保存完成', payload.fileName, payload.file);
      break;
    case 'document:error':
      console.error('操作失败', payload.message);
      break;
  }
});
```

---

## 打开文档

### 通过 URL

> **这个 URL 必须允许 CORS。** 取文件的是浏览器而不是服务器，所以响应里要有覆盖编辑器所在
> 页面的 `Access-Control-Allow-Origin` 头。没有它，请求在编辑器拿到第一个字节之前就被拦掉了；
> URL 上的 `?src=`、`?file=` 同理。这是接入时最容易踩的一脚：如果一个文件手动下载能打开、
> 走编辑器打不开，先看响应头。跨域跳转也要一路带着这个头。
> 加不了的场景（第三方主机、签名 URL、需要鉴权的接口），改由父页面自己 fetch，再用
> `document:open-buffer` 把字节传进来。

```js
sendEditorCommand('document:open-url', {
  url: 'https://example.com/files/demo.xlsx',
  fileName: 'demo.xlsx',
  readonly: false,
});
```

如果 URL 需要授权头，可以传 `fetchOptions`。但对于需要鉴权的文件，更推荐由父系统自己 `fetch` 后传入二进制数据：

```js
sendEditorCommand('document:open-url', {
  url: 'https://example.com/api/files/1',
  fileName: 'demo.xlsx',
  fetchOptions: { headers: { Authorization: `Bearer ${token}` } },
});
```

### 通过本地文件选择

```js
const input = document.createElement('input');
input.type = 'file';
input.accept = '.xlsx,.xls,.csv,.docx,.doc,.pptx,.ppt';
input.onchange = () => {
  sendEditorCommand('document:open-file', { file: input.files[0], readonly: false });
};
input.click();
```

### 通过父系统授权请求（推荐用于受保护文件）

```js
const response = await fetch('/api/files/1', {
  headers: { Authorization: `Bearer ${token}` },
});
const buffer = await response.arrayBuffer();
sendEditorCommand('document:open-buffer', { fileName: 'demo.xlsx', buffer, readonly: false });
```

---

## 只读模式

在打开文档时通过 `readonly` 字段设置，或随时切换：

```js
sendEditorCommand('document:set-readonly', { readonly: true });
```

只读模式下编辑权限关闭，但导出仍然可用：`document:save` 会通过 `document:saved`
返回当前字节（只读禁止的是编辑，不是下载）。embed iframe 内 File 页签的下载
控件在父页没有发起 `document:save` 时，也会触发本地下载。

---

## 保存并上传

保存命令触发编辑器导出当前文档，通过 `document:saved` 返回 `File` 对象。默认保存为当前文档自身的格式（`.docx` 存为 DOCX、`.csv` 存为 CSV……），通过 `targetExt` 指定其他格式。

```js
sendEditorCommand('document:save', { targetExt: 'XLSX' }); // XLSX、DOCX、PPTX、CSV
```

默认情况下，命令会等待编辑器返回**编辑后**的文件。超时则返回 `document:error`，避免误上传原始文件。如需超时时回传原文件，显式开启：

```js
sendEditorCommand('document:save', { targetExt: 'XLSX', returnOriginalOnTimeout: true });
```

父页面拿到文件后上传：

```js
window.addEventListener('message', async (event) => {
  if (event.origin !== editorOrigin) return;
  const { type, payload } = event.data || {};
  if (type !== 'document:saved') return;

  await fetch('/api/files/1', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: payload.file,
  });
});
```

> **注意：** 不要只用 `file.size` 判断文件是否变化。`.xlsx` 是 zip 压缩包格式，轻微编辑后文件大小可能完全相同。内置的 `/embed-demo.html` 每次保存都会在日志中打印 `sha256` 哈希值，方便调试。

### 由父页面处理用户的保存（`embedSave`）

嵌入模式下，用户主动保存（Ctrl+S、工具栏保存图标、文件 > 保存）会下载一份副本，父页面不会收到通知。如果文档存在自己的服务器上，可以在编辑器地址里加 `embedSave=1`，改由父页面处理保存：

```html
<iframe src="https://your-deployment/editor?embed=1&embedSave=1&embedOrigin=https://your-system.example.com"></iframe>
```

开启后，编辑器向父页面发送 `document:save-requested`，不再下载。父页面用已有的 `document:save` 命令响应，并在 `document:saved` 中拿到文件：

```js
window.addEventListener('message', (event) => {
  if (event.origin !== editorOrigin) return;
  if (event.data?.type === 'document:save-requested') sendEditorCommand('document:save');
});
```

`embedSave` 的取值与 `embed` 一样，可以是 `1`、`true` 或留空。不加这个参数时行为不变，保存仍会下载副本。"下载为"和文件菜单里的导出不属于保存，始终会下载。

如果父页面 3 秒内既没有发 `document:save`，也没有发 `document:save-status`，编辑器会提示用户并下载一份副本，不会出现按了保存却毫无反应的情况。

`document:save-status` 是可选的，用来让编辑器把保存结果告诉用户，发送后没有回复消息：

```js
sendEditorCommand('document:save-status', { status: 'pending' }); // 还需要时间（例如正在弹确认框），不要退回下载
sendEditorCommand('document:save-status', { status: 'saved' }); // 提示“已保存”
sendEditorCommand('document:save-status', { status: 'failed', message: '空间不足' }); // 提示保存失败，message 可省略
```

上传失败时请发送 `failed`。`document:saved` 只表示父页面已经拿到字节，不代表已经存好，而编辑器此时就会清除未保存标志（见[跟踪未保存的修改](#跟踪未保存的修改)）。`failed` 会恢复这个标志，用户可以再次按保存重试。`saved` 只用于提示，父页面有自己的提示时可以不发。

---

## 查询当前状态

```js
sendEditorCommand('document:get-state');
// 响应：{ type: 'document:state', payload: { readonly: false, hasDocument: true, dirty: false } }
```

---

## 跟踪未保存的修改

编辑器会告诉父页面：当前文档是否有父页面尚未拿到的修改。父页面据此决定何时保存（切换文档、空闲定时器、关闭自己的页面），而不必导出没人动过的文档。

```js
window.addEventListener('message', (event) => {
  if (event.origin !== editorOrigin) return;
  const { type, payload } = event.data || {};
  if (type === 'document:dirty-changed') {
    console.log(payload.dirty ? '有未保存的修改' : '已全部保存');
  }
});
```

- `document:dirty-changed` 只在状态翻转时推送，而不是每次按键：第一次编辑后是 `{ dirty: true }`，一次 `document:save` 覆盖了全部修改（或撤销回到保存时的状态）后是 `{ dirty: false }`。
- `document:save` 成功即清除标志：父页面已经拿到字节。导出进行中做的修改不在这份字节里，文档仍保持 dirty——请检查 `document:saved` 的 `payload.dirty`，为 `true` 时再保存一次。
- 父页面一侧上传失败时编辑器无从得知：在上传成功之前请自己保留"需要保存"的状态。
- 带 `returnOriginalOnTimeout: true` 的 `document:save` 永远不会清除标志，因为超时返回的可能是原始文件。
- 打开另一篇文档会把标志重置为 `false`。

---

## 消息类型参考

| 方向            | 类型                        | 说明                                       |
| --------------- | --------------------------- | ------------------------------------------ |
| 父页面 → iframe | `document:open-url`         | 通过 URL 打开文档                          |
| 父页面 → iframe | `document:open-file`        | 通过 `File` / `Blob` 打开文档              |
| 父页面 → iframe | `document:open-buffer`      | 通过 `ArrayBuffer` / `Uint8Array` 打开文档 |
| 父页面 → iframe | `document:set-readonly`     | 设置只读或可编辑                           |
| 父页面 → iframe | `document:save`             | 保存并返回 `File`                          |
| 父页面 → iframe | `document:save-status`      | 告知保存结果（`{ status, message? }`）     |
| 父页面 → iframe | `document:get-state`        | 查询当前状态                               |
| iframe → 父页面 | `document:ready`            | 编辑器初始化完成                           |
| iframe → 父页面 | `document:opened`           | 文档打开完成                               |
| iframe → 父页面 | `document:readonly-changed` | 只读状态已切换                             |
| iframe → 父页面 | `document:saved`            | 保存完成，返回文件（含 `dirty`）           |
| iframe → 父页面 | `document:dirty-changed`    | 未保存标志翻转（`{ dirty }`）              |
| iframe → 父页面 | `document:save-requested`   | 用户按下保存（仅在 `embedSave=1` 时发送）  |
| iframe → 父页面 | `document:state`            | 当前状态响应                               |
| iframe → 父页面 | `document:error`            | 操作失败                                   |
