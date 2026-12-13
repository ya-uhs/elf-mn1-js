# 変更履歴 / Changelog

## 0.2.0

- `connect()` は、接続できないときと、途中で `disconnect()` したときに例外になります。
- 接続の途中で切ったあとに、カメラが動き出したり、次の接続まで切れたりする不具合を直しました。
- 設定の保存先が変わりました。調整した値は初期値に戻ります。
- `MN1Driver`、`DRIVER_PARAMS`、`DEFAULT_DISTANCE_MM`、`EYE_SEPARATION_MM`、`panelViewport` は公開しなくなりました。ドライバは `createDriver()` で作ります。
- 設定の `force` と、URL の `?src=`、`?layout=`、`?shape=`、`?lang=` を廃止しました。

---

- `connect()` now throws if the connection fails or is cancelled with `disconnect()`.
- Fixed the camera starting, or the next connection dropping, after cancelling a connection in progress.
- Settings are stored under a new key, so adjusted values return to their defaults.
- `MN1Driver`, `DRIVER_PARAMS`, `DEFAULT_DISTANCE_MM`, `EYE_SEPARATION_MM` and `panelViewport` are no longer exported. Create a driver with `createDriver()`.
- Removed the `force` setting and the `?src=`, `?layout=`, `?shape=` and `?lang=` URL parameters.

## 0.1.0

- 最初のリリース / First release
