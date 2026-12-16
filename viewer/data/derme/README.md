# Derme 2025 Ekspediyonu

Shared viewer, WGS84 AEQD origin at Derme-2, 1617 m survey datum. 2020 and 2025 survey declinations +5.37° and +5.52°. One model only. No GPS tracks in supplied KMZ. The DEM is supplied as a reprojected 25 m little-endian signed-int16 raster (531 × 564; -32768 nodata). Model uses existing LRUD GLB converted without remeshing to absolute-elevation XYZ float32 followed by uint32 triangle indices. Binary asset installation required before deployment: copy terrain.i16 and model.bin into this directory. Other source data and validation report are provided in the install archive. Do not merge until these assets are present and browser tests pass.

DEM and survey datum differ at entrance: survey 1617 m; resampled DEM 1604.75 m. Model heights are unchanged. Original KMZ Derme-2 point is 2.62 m from surveyed entrance and retained as source metadata only. Other cave and camp markers are placed on DEM. No hypothetical cave geometry.

## Install and verify

The asset package contains only the two binary files needed for this branch. Copy them to `viewer/data/derme/` and commit them on `feature/derme-2025-viewer`. Expected SHA-256 and sizes:

- model.bin: 6341880 bytes; 6ea00acdc66037dfcba282f08c797c3a426ce3eb6cfc1ae99ddef29ffa97b665
- terrain.i16: 598968 bytes; e5f61e585a823485cc1822fe5722d135e71022ed5c43b1603dde7b6286dd2853

Run `node tools/test-derme-data.mjs` from the repository root after installing the files. Serve the branch with a local HTTP server and test `viewer/derme/` with the existing WebGL viewer. Confirm satellite connectivity, input latency, labels, layer toggles, profiles, cutaways, entrance focus and cave view. Browser tests have not yet been performed; the GitHub Pages main site is not updated.
