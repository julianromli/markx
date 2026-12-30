import { expect, it } from "vitest"

import { sendCodeFailure, verifyCodeFailure } from "./auth-errors"

const SECRET = 'relation "users" at db.internal:5432'

it.each([0, 400, 401, 403, 404, 422, 429, 500, 503])(
  "never shows the auth server's own message (%i)",
  (status) => {
    const error = { status, message: SECRET }
    expect(sendCodeFailure(error).error).not.toMatch(/users|internal|5432/)
    expect(verifyCodeFailure(error).error).not.toMatch(/users|internal|5432/)
  }
)

it("tells a lost connection apart from a refused code", () => {
  const offline = new TypeError("Failed to fetch")
  expect(sendCodeFailure(offline).error).toMatch(/connection/)
  expect(verifyCodeFailure(offline).error).toMatch(/connection/)
})

it.each([
  ["Please wait 5 minutes before requesting another code.", "5 minutes"],
  ["Please wait 42s before requesting another code.", "42 seconds"],
  ["Too many requests", "a few minutes"],
])("says how long to wait: %s", (message, time) => {
  expect(sendCodeFailure({ status: 429, message })).toEqual({
    error: `Please wait ${time} before requesting another code.`,
    isRateLimited: true,
  })
})

it.each([
  [400, "Invalid OTP", /isn't right/],
  [400, "OTP expired", /has expired/],
  [403, "Too many attempts", /Too many wrong codes/],
  [500, "", /try again in a moment/],
])("explains a refused code: %i %s", (status, message, text) => {
  expect(verifyCodeFailure({ status, message }).error).toMatch(text)
})
