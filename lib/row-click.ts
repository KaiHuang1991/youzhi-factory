import type { MouseEvent as ReactMouseEvent } from "react";

/** 整行可点跳转：拖选复制文字时不当成点击 */
export function rowClick(go: () => void) {
  let startX = 0;
  let startY = 0;
  return {
    onMouseDown: (event: ReactMouseEvent) => {
      startX = event.clientX;
      startY = event.clientY;
    },
    onClick: (event: ReactMouseEvent) => {
      if ((event.target as HTMLElement).closest("a, button, input, select, textarea, label")) return;
      if (Math.hypot(event.clientX - startX, event.clientY - startY) > 5) return;
      if (window.getSelection()?.toString()) return;
      go();
    },
  };
}
