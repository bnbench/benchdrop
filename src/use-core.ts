"use client";
import { useEffect, useState } from "react";
import { isReady, ready } from "./core";

/** True once the Rust core has started, so a component can redraw then. */
export function useCore(): boolean {
  const [now, setNow] = useState(isReady);
  useEffect(() => {
    if (!isReady()) ready().then(() => setNow(true), () => {});
  }, []);
  return now;
}
