// The icon a phone puts on its home screen.
import type { APIRoute } from "astro";
import { homeIcon, png } from "../lib/icon";

export const GET: APIRoute = async () =>
  new Response(new Uint8Array(await png(homeIcon, 180)), { headers: { "Content-Type": "image/png" } });
