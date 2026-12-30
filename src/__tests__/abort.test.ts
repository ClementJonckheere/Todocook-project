import { timeoutSignal, withTimeout } from "@/lib/abort";

// Safari < 17.4 (AbortSignal.any absent) et < 16 (AbortSignal.timeout absent)
describe("délais compatibles avec les anciens Safari", () => {
  const native = { any: AbortSignal.any, timeout: AbortSignal.timeout };
  beforeEach(() => {
    jest.useFakeTimers();
    Object.defineProperty(AbortSignal, "any", { value: undefined, configurable: true, writable: true });
    Object.defineProperty(AbortSignal, "timeout", { value: undefined, configurable: true, writable: true });
  });
  afterEach(() => {
    jest.useRealTimers();
    Object.defineProperty(AbortSignal, "any", { value: native.any, configurable: true, writable: true });
    Object.defineProperty(AbortSignal, "timeout", { value: native.timeout, configurable: true, writable: true });
  });

  it("annule après le délai, avec une erreur TimeoutError", () => {
    const signal = timeoutSignal(1000);
    expect(signal.aborted).toBe(false);
    jest.advanceTimersByTime(1000);
    expect(signal.aborted).toBe(true);
    expect((signal.reason as Error).name).toBe("TimeoutError");
  });

  it("suit le premier des deux : démontage de l'écran ou délai", () => {
    const screen = new AbortController();
    const signal = withTimeout(screen.signal, 1000);
    screen.abort();
    expect(signal.aborted).toBe(true);
    expect((signal.reason as Error).name).toBe("AbortError");

    const late = withTimeout(new AbortController().signal, 1000);
    jest.advanceTimersByTime(1000);
    expect((late.reason as Error).name).toBe("TimeoutError");

    const closed = new AbortController();
    closed.abort();
    expect(withTimeout(closed.signal, 1000).aborted).toBe(true);
  });
});
