// パネルの寸法と、4K 信号の中の位置。
//
// 座標: パネル中心からの mm。+X 右、+Y 上、+Z 視聴者側。パネルは z=0。
// パネルの物理寸法は 68.04 × 136.08 mm、4K 信号の中の表示範囲は 1080 × 2160 画素。

export const PANEL_MM = { w: 68.04, h: 136.08 };
export const APERTURE = { w: 1080, h: 2160 };
export const DEFAULT_DISTANCE_MM = 380;
export const EYE_SEPARATION_MM = 63;

/** 4K 信号の中で、パネルに映る範囲（ラスタの画素）。3840x2160 なら {x:1380, y:0, width:1080, height:2160} */
export function panelViewport(rasterWidth, rasterHeight) {
  if (rasterHeight < 2 || rasterWidth < rasterHeight / 2) return null;
  const width = Math.floor(rasterHeight / 2);
  return { x: Math.floor((rasterWidth - width) / 2), y: 0, width, height: rasterHeight };
}
