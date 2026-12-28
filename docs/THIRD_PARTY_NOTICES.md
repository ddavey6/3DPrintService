# Third-Party Data & Open-Source Notices

## Filament Catalogue Seed — SpoolmanDB

- **Project:** [Donkie/SpoolmanDB](https://github.com/Donkie/SpoolmanDB)
- **License:** MIT License
- **Usage:** Official Bambu Lab filament names, material types, colour hex swatches, nominal spool weights, empty spool weights, and reference extruder/bed temperatures are seeded via `scripts/generate-bambu-seed.mjs` into `apps/api/migrations/0003_seed_bambu_catalogue.sql`.
- **No fabricated commercial data:** Canadian retail replacement prices, SKUs, supplier URLs, and Bambu colour codes are intentionally left blank/null unless explicitly imported or edited by the business owner.

## Core Runtime Libraries

- `hono`, `zod`, `react`, `react-dom`, `react-router-dom`, `papaparse`, `read-excel-file`, `write-excel-file`, `fflate`, `three` (`STLLoader`, `OBJLoader`, `ThreeMFLoader`, `OrbitControls`) — **MIT License**.
- `tesseract.js` — **Apache-2.0 License** (in-browser WebAssembly OCR; loaded lazily only when processing a screenshot).
