import { WELCOME_HIDDEN_KEY } from "../src/lib/markx/welcome"

/** Browser storage of someone who already dismissed the welcome dialog. */
export function returningVisitor(baseURL: string) {
  return {
    cookies: [],
    origins: [
      {
        origin: new URL(baseURL).origin,
        localStorage: [{ name: WELCOME_HIDDEN_KEY, value: "1" }],
      },
    ],
  }
}
