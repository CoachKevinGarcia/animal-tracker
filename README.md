# Animal Tracker

A gift site that follows real, tagged animals day by day.

- Live tracks: OCEARCH (via its public tracker feed)
- Bald eagles: Bald Eagle Tracking Alliance, study "Bald Eagle (Haliaeetus leucocephalus) in the Pacific Northwest" on Movebank (CC BY-NC)
- White storks: Max Planck Institute of Animal Behavior, LifeTrack White Stork studies on Movebank (CC BY)
- Past tracks: NOAA / U.S. IOOS Animal Telemetry Network archive
- Olive baboons: Isbell LA, Bidner LR (2024), Data from: Study "Leopards, vervets, and baboons in Laikipia, Kenya" [baboons], Movebank Data Repository, doi:10.5441/001/1.625 (CC BY 4.0)
- Jaguars: Morato RG and others (2018), Data from: Jaguar movement database, Movebank Data Repository, doi:10.5441/001/1.3c4fv0m4 (CC0)
- Elephants: Data from: Study "African elephants in Etosha National Park (data from Tsalyuk et al. 2018)", Movebank Data Repository, doi:10.5441/001/1.3nj3qj45_2 (CC BY-NC 4.0)
- Imagery: Esri World Imagery, NASA Blue Marble
- Water depth: NOAA NCEI bathymetry (DEM mosaic). Sea temperature: Open-Meteo Marine (live animals), NOAA OISST v2.1 (past animals). Ground elevation: Open-Meteo (Copernicus DEM)
- Rivers, lakes and waterholes near the past land animals: © OpenStreetMap contributors (ODbL), via Overpass
- Place names: Natural Earth. Weather: Open-Meteo. Species photos: Wikimedia Commons (credited on the page)

`pipeline/update.py` runs on a schedule (see `.github/workflows/update.yml`), refreshes `data/`, and publishes the site with GitHub Pages.
Personal, non-commercial project.
