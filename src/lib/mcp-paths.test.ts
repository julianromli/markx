import { describe, expect, it } from "vitest"

import { isMcpRequest, mcpEndpoints } from "./mcp-paths"

describe("mcpEndpoints", () => {
  it.each([
    "https://markx.app/x",
    "https://www.markx.app/",
    "https://mcp.markx.app/",
  ])("splits app and MCP hosts in production: %s", (url) => {
    expect(mcpEndpoints(url)).toEqual({
      appOrigin: "https://markx.app",
      mcpOrigin: "https://mcp.markx.app",
      serverUrl: "https://mcp.markx.app",
    })
  })

  it("shares one origin elsewhere", () => {
    expect(mcpEndpoints("http://localhost:3000/connect")).toEqual({
      appOrigin: "http://localhost:3000",
      mcpOrigin: "http://localhost:3000",
      serverUrl: "http://localhost:3000/mcp",
    })
  })
})

describe("isMcpRequest", () => {
  it.each([
    "https://mcp.markx.app/",
    "https://mcp.markx.app/mcp",
    // The app and its session cookies must never be served on this host.
    "https://mcp.markx.app/api/auth/get-session",
    "https://mcp.markx.app/oauth/authorize",
    "http://localhost:3000/mcp",
    "http://localhost:3000/oauth/token",
    "http://localhost:3000/oauth/register",
    "http://localhost:3000/.well-known/oauth-authorization-server",
    "http://localhost:3000/.well-known/oauth-protected-resource/mcp",
  ])("sends %s to the OAuth provider", (url) => {
    expect(isMcpRequest(url)).toBe(true)
  })

  it.each([
    "https://markx.app/",
    "https://markx.app/mcp",
    "https://markx.app/oauth/authorize",
    "http://localhost:3000/oauth/authorize",
    "http://localhost:3000/mcp-other",
    "http://localhost:3000/connect",
  ])("leaves %s to the app", (url) => {
    expect(isMcpRequest(url)).toBe(false)
  })
})
