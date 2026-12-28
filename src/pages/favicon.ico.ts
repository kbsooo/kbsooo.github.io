// The name again, at the address a browser asks by itself for a file that names
// no icon, such as the slides.
import type { APIRoute } from "astro";
import { ico, nameIcon } from "../lib/icon";

export const GET: APIRoute = async () =>
  new Response(await ico(nameIcon), { headers: { "Content-Type": "image/x-icon" } });
