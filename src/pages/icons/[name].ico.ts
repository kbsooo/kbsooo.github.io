// The icons on the browser's tabs: the name, and the number of each day of Daily.
import type { APIRoute, GetStaticPaths } from "astro";
import { days } from "../../lib/daily";
import { dayIcon, ico, nameIcon } from "../../lib/icon";

export const getStaticPaths = (() => [
  { params: { name: "kbsoo" }, props: { icon: nameIcon } },
  ...days.map(({ date }) => ({ params: { name: date }, props: { icon: dayIcon(date) } })),
]) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) =>
  new Response(await ico(props.icon), { headers: { "Content-Type": "image/x-icon" } });
