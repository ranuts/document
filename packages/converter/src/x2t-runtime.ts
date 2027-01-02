import { fetchWasmResponse, x2tInstantiateError } from './x2t-loading';

/**
 * Install Emscripten's `Module.instantiateWasm` hook so x2t.wasm is compiled
 * straight off the network instead of holding a 40+ MB buffer alongside the
 * 284 MB WASM heap (GitHub #144).
 */
export function installStreamingInstantiate(wasmPath: string, onFailure: (failure: Error) => void): void {
  const globalScope = window as unknown as {
    Module?: Record<string, unknown> & { instantiateWasm?: unknown };
  };
  if (globalScope.Module?.instantiateWasm) return;

  const instantiateWasm = (
    imports: WebAssembly.Imports,
    successCallback: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void,
  ): Record<string, never> => {
    void (async () => {
      try {
        const response = await fetchWasmResponse(wasmPath);
        if (!response.body) throw new Error('x2t WASM response has no body to stream');
        // Re-wrapped only to state the Content-Type: the body is already the
        // decoded module, but instantiateStreaming rejects anything not
        // labelled application/wasm and we would rather not depend on each
        // host typing a `.wasm` file correctly.
        const { instance, module } = await WebAssembly.instantiateStreaming(
          new Response(response.body, { headers: { 'Content-Type': 'application/wasm' } }),
          imports,
        );
        successCallback(instance, module);
      } catch (error) {
        console.error('x2t WASM instantiation failed:', error);
        const failure = x2tInstantiateError(error);
        onFailure(failure);
        // Still rethrown: an unhandled rejection carrying the `X2T module`
        // prefix is what a host's open-failure handling reads.
        throw failure;
      }
    })();
    return {};
  };

  globalScope.Module = { ...globalScope.Module, instantiateWasm };
}

/**
 * Fallback for engines without streaming instantiation: buffer the decoded
 * WASM bytes on `window.Module.wasmBinary` before x2t.js runs.
 */
export async function prepareWasmBinary(wasmPath: string): Promise<void> {
  const globalScope = window as unknown as {
    Module?: Record<string, unknown> & { wasmBinary?: ArrayBuffer };
  };
  if (globalScope.Module?.wasmBinary) return; // already prepared

  const response = await fetchWasmResponse(wasmPath);
  const wasmBinary = await response.arrayBuffer();

  // Pre-seed the global Module so x2t.js (which reuses an existing global
  // Module) picks up the binary. Preserve any properties already set.
  globalScope.Module = { ...globalScope.Module, wasmBinary };
}
