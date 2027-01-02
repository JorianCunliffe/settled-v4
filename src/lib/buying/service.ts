import { benefits } from "./benefits";
import { property } from "./property";
import { value } from "./value";
import { reports } from "./reports";
import { offers } from "./offers";
import { orders } from "./orders";
import { recovery } from "./recovery";
import { members } from "./members";
import { Context, Fault } from "./core";
import { hosts } from "./hosts";
export async function handle(c: Context) {
  const result =
    (await hosts(c)) ??
    (await members(c)) ??
    (await recovery(c)) ??
    (await offers(c)) ??
    (await orders(c)) ??
    (await value(c)) ??
    (await reports(c)) ??
    (await property(c)) ??
    (await benefits(c));
  if (result === undefined) throw new Fault(404, "not_found");
  return result;
}
