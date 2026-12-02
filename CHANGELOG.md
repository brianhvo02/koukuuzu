# Changelog

All notable changes to Kōkūzu (航空図) are recorded here, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/) (0.y.z until 1.0).

## [Unreleased]

## [1.0.0] - 2026-12-01

The first public release, under the GNU General Public License, version 3 or later.

### Changed

- The browser remembers the picked folders under new storage names, so after updating you pick your Jeppesen and X-Plane folders once more.
- The source is now public. It holds only the app, its tests and synthetic fixtures, and no Jeppesen material.

## [0.9.2] - 2026-11-21

### Fixed

- Satellite clouds: a tile that fails or comes slowly is shown from a coarser one meanwhile and retried sooner, instead of leaving a blank square; the label's image times are those of the images drawn.

## [0.9.1] - 2026-11-21

### Changed

- Satellite clouds fade out near the edge of each satellite's view, so the cold slant there no longer shows as storm tops.

### Fixed

- Served by Kakunōko, the family bar leaves out Kōhō until Kakunōko serves it, instead of linking to a page that isn't there.

## [0.9.0] - 2026-11-21

### Added

- Satellite clouds worldwide on the map, opt-in: infrared cloud tops from NASA GIBS (GOES-East, GOES-West, Himawari) and, for Europe, Africa and the Indian Ocean, EUMETSAT's Meteosat images at least an hour old (with a 10-minute margin), clouds only with the coldest tops in colour on one scale, under radar and every symbol, with the image times and the credit.

## [0.8.1] - 2026-11-21

### Changed

- Kōkūzu has a new address, https://koukuuzu.pages.dev (short name `koukuuzu`, was `kokuzu`). The old address now sends you there and brings along what your browser remembered: settings, flight plan, pins, notes and drawings. A browser that only opens the new address is offered **Bring your settings over** on the folder screen, which fetches the same from the old one. Pick the chart folders once more at the new address. Served by Kakunōko, the page is at `/koukuuzu/` and keeps what it remembered.
- Display names carry their macrons: Kōro, Kakunōko, Kyōyū.

### Fixed

- VATSIM: sectors with holes draw the holes empty; off-screen sectors and ATC tags are skipped; the traffic pill's corners are drawn round; the VATSpy cache is written more safely.

## [0.8.0] - 2026-11-20

### Added

- VATSIM traffic and ATC on the map, opt-in: online aircraft with a card for each, and online controllers tagging their airports and outlining centre sectors, with frequencies on the Info tab and a button to set the COM standby.

## [0.7.0] - 2026-11-20

### Added

- Weather on the map, opt-in: SIGMETs, international SIGMETs and G-AIRMETs drawn with their altitudes (tap one for its text), and US radar.

## [0.6.0] - 2026-11-20

### Added

- Enroute chart presets on the map: IFR high, IFR low and VFR, each showing what matters at that level (high and low airways with the X-Plane folder); Auto follows the aircraft's altitude when the sim is connected.

## [0.5.0] - 2026-11-20

### Changed

- Kōkūzu joins the Kyoten Kuukou family: the family bar along the top leads to the other apps, with the family's colours, type and focus ring; the home server is now called Kakunouko.
- Controls, type and figures follow the family kit; on a phone the header takes two rows.

### Fixed

- No flash of the wrong theme when the page loads.

## [0.4.0] - 2026-11-20

### Added

- With the X-Plane 12 folder, the airport panel shows each airport's name, city, runways with length, width and surface, frequencies and ILS with tune buttons, and runway crosswind, from Custom Data and X-Plane's global airports (`apt.dat`).
- Airport search by name and city with the X-Plane folder alone.
- Runway lines and ILS feathers on the map come from the X-Plane folder when it is open.
- `apt.dat` is read once in the background, with its progress in the status bar, and kept in the browser until the file changes.

### Fixed

- With the X-Plane folder, airspace limits outside the US read as flight levels above the local transition altitude; a figure that could be either is marked with ?.

## [0.3.1] - 2026-11-20

### Fixed

- Choosing an approach and its transition no longer pushes the map toolbar onto a second row on systems with wider fonts.

## [0.3.0] - 2026-11-20

### Added

- Chart tabs follow the flight: Info, airspace, airport, SIDs, STARs, then approaches.
- Pinned charts come first in every tab.
- The approaches your flight plan points to are starred and listed first, in the approach tab and the flight strip.
- Opening an approach chart while a plan is loaded pins it for that plan.

### Fixed

- A long procedure name no longer pushes the map toolbar onto a second row.

## [0.2.0] - 2026-11-20

### Added

- SIDs, STARs and approaches from the X-Plane folder, drawn leg by leg with arcs, procedure turns, holds and the missed approach.
- Approach transitions and the chart's altitude bars, speeds and glide path on the map as you zoom in.
- The approach Kouro writes into a flight plan drawn on the map, with a note when your X-Plane data lacks it.
- Tap a procedure fix on the map for its details.
- A profile strip under the map showing the approach with your aircraft on it.

## [0.1.0] - 2026-11-19

The first versioned release, describing Kōkūzu as deployed on this date.

### Added

- Jeppesen terminal and VFR charts read from your own Jeppesen folder, with search by ICAO, IATA, name or city, chart tabs, chart NOTAMs, pins, drawing on charts and printing.
- A moving map of the world with airports, navaids, waypoints, airways, airspace, holds, obstacles, MORA shading and figures, and the chosen SID or STAR drawn as flown; georeferenced charts laid over the map.
- An optional X-Plane folder as the main source of navigation data, with Jeppesen filling the gaps: control zones, class A, ATC centre sectors and minimum sector altitudes on the map.
- A companion for X-Plane 12: your aircraft on the map and on the plate, its trail, follow and track-up, the next waypoint, and buttons to set radios, course, altimeter and squawk.
- Flight plans from a `.fms` file, from Kouro's "View on map" link or from SimBrief, with a route list, a briefing view and the route's charts pinned.
- Airport weather (METAR and TAF with crosswind, ATIS), winds aloft and oceanic tracks, each opt-in.
- Map backgrounds: Mapbox outdoors or satellite, Sentinel-2 imagery, or MORA shading that fetches nothing.
- Light and dark themes with night charts.
- Runs from a self-hosted Kuukou server on your own network, with your folders served to your own devices and tuning shared through a sim-control lock.
