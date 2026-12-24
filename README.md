# Animal Tracker

A gift site that follows real, tagged animals day by day.

- Live tracks: OCEARCH (via its public tracker feed)
- Bald eagles: Bald Eagle Tracking Alliance, study "Bald Eagle (Haliaeetus leucocephalus) in the Pacific Northwest" on Movebank (CC BY-NC)
- White storks: Max Planck Institute of Animal Behavior, LifeTrack White Stork studies on Movebank (CC BY)
- Past tracks: NOAA / U.S. IOOS Animal Telemetry Network archive
- Imagery: Esri World Imagery, NASA Blue Marble
- Place names: Natural Earth. Weather: Open-Meteo. Species photos: Wikimedia Commons (credited on the page)

`pipeline/update.py` runs on a schedule (see `.github/workflows/update.yml`), refreshes `data/`, and publishes the site with GitHub Pages.
Personal, non-commercial project.
