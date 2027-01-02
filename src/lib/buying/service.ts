import { Context, Fault } from "./core";
import { hosts } from "./hosts";
export async function handle(c: Context) {
  const result = await hosts(c);
  if (result === undefined) throw new Fault(404, "not_found");
  return result;
}
