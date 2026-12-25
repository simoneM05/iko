import { useLayoutEffect } from "react";

/** For the page of a see-through window: the themed ground of the app goes,
 *  only what the page draws shows. */
export function useTransparentPage() {
  useLayoutEffect(() => {
    const { documentElement: root, body } = document;
    root.style.background = "transparent";
    body.style.background = "transparent";
    body.style.border = "0";
    body.style.overflow = "hidden";
  }, []);
}
