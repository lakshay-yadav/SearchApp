# Fixes applied

- Selects the best Nominatim locality result instead of blindly using the first result.
- Uses the selected OSM administrative way/relation as an Overpass area for Entire City searches when available.
- Uses the Nominatim bounding box only when no Overpass area ID exists.
- Removes the silent Entire City -> 12 km fallback that could mislabel partial results.
- Removes the Overpass mirrors already observed returning a database error or HTML instead of JSON in the user's tests.
- Enables all 10 institution categories by default.
- Adds an explicit 12 km radius option to compare against the standalone CLI run.
- Logs geocoding, scope, batch, raw-element, and normalized-record diagnostics in the browser console.

## Compare with the standalone script

For a direct comparison with the reported Gurugram CLI run, choose `12 km radius (CLI comparison)`, leave all 10 categories selected, and search `Gurugram`, `Haryana`, `India`. Results can still differ because the public Overpass dataset changes and the CLI and browser may reach different mirrors/times.


## Follow-up reliability fix

- Removed Overpass `area(id)` dependency from Entire City queries. Some Overpass mirrors do not have the derived area available, which can lead to empty results. Entire City now queries the Nominatim bounding box directly.
- Changed the default scope to 12 km radius to match the standalone CLI run that returned 285 institutions. Entire City remains selectable.
- Added clearer zero-result diagnostics and per-batch console table output.
