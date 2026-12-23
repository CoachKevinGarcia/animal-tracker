# Animal Tracker

A gift site that follows real, tagged animals day by day.

- Live tracks: OCEARCH (via its public tracker feed)
- Past tracks: NOAA / U.S. IOOS Animal Telemetry Network archive
- Imagery: Esri World Imagery, NASA Blue Marble
- Place names: Natural Earth. Weather: Open-Meteo. Species photos: Wikimedia Commons (credited on the page)

`pipeline/update.py` runs on a schedule (see `.github/workflows/update.yml`), refreshes `data/`, and publishes the site with GitHub Pages.
Personal, non-commercial project.
