import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  THEME_STORAGE_KEY,
  ThemeProvider,
  applyInitialTheme,
  useTheme,
} from "./theme-context"

describe("ThemeContext", () => {
  let darkMatches = false
  let listeners: Array<() => void> = []

  beforeEach(() => {
    window.localStorage.clear()
    document.documentElement.classList.remove("dark")
    document.documentElement.style.colorScheme = ""
    darkMatches = false
    listeners = []

    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        get matches() {
          return query.includes("dark") ? darkMatches : false
        },
        media: query,
        addEventListener: (_: string, cb: () => void) => {
          listeners.push(cb)
        },
        removeEventListener: (_: string, cb: () => void) => {
          listeners = listeners.filter((item) => item !== cb)
        },
      })),
    })
  })

  afterEach(() => {
    document.documentElement.classList.remove("dark")
    document.documentElement.style.colorScheme = ""
    window.localStorage.clear()
  })

  it("支持 light / dark / system 三态循环切换并持久化到 localStorage", () => {
    const { result } = renderHook(() => useTheme(), {
      wrapper: ({ children }) => <ThemeProvider>{children}</ThemeProvider>,
    })

    expect(result.current.theme).toBe("system")
    expect(result.current.resolvedTheme).toBe("light")
    expect(document.documentElement.classList.contains("dark")).toBe(false)

    // system -> light -> dark -> system
    act(() => result.current.cycleTheme())
    expect(result.current.theme).toBe("light")
    expect(result.current.resolvedTheme).toBe("light")
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light")

    act(() => result.current.cycleTheme())
    expect(result.current.theme).toBe("dark")
    expect(result.current.resolvedTheme).toBe("dark")
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark")
    expect(document.documentElement.classList.contains("dark")).toBe(true)

    act(() => result.current.cycleTheme())
    expect(result.current.theme).toBe("system")
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("system")
    expect(document.documentElement.classList.contains("dark")).toBe(false)
  })

  it("在 system 模式下响应系统深色偏好变化，且 applyInitialTheme 同步写入 class", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark")
    const initial = applyInitialTheme()
    expect(initial).toBe("dark")
    expect(document.documentElement.classList.contains("dark")).toBe(true)

    window.localStorage.setItem(THEME_STORAGE_KEY, "system")
    const { result } = renderHook(() => useTheme(), {
      wrapper: ({ children }) => <ThemeProvider>{children}</ThemeProvider>,
    })
    expect(result.current.resolvedTheme).toBe("light")

    act(() => {
      darkMatches = true
      for (const listener of listeners) listener()
    })
    expect(result.current.resolvedTheme).toBe("dark")
    expect(document.documentElement.classList.contains("dark")).toBe(true)
  })
})
