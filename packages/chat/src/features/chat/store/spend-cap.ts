import { usageSessionTotal } from "@thock/ipc/usage";
import { partsFromRows } from "../cost-counter";

/** Whether a chat has already spent `capUsd` of real money (a subscription
 *  never counts). A figure that cannot be read does not stop the chat: the cap
 *  is a courtesy of the app, not a billing guard. */
export async function overSpendCap(engine: string, sessionId: string, capUsd: number): Promise<boolean> {
  try {
    return partsFromRows(await usageSessionTotal(engine, sessionId)).spend.usd >= capUsd;
  } catch (error) {
    console.warn("[chat] could not read what the chat has cost:", error);
    return false;
  }
}
