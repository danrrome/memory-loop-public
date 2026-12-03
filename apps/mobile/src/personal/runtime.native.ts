import { LocalCollection } from "./collection";
import { PersonalClient } from "./client";
import { preparedPersonalStorage } from "./storage";

let instance: PersonalClient | undefined;
export function personalClient(): PersonalClient {
  if (instance) return instance;
  // The gate has already restored/replayed the selected external library.
  // Every later mutation uses its journal before confirming a saved result.
  const { driver, media } = preparedPersonalStorage();
  instance = new PersonalClient(new LocalCollection(driver, media));
  return instance;
}
