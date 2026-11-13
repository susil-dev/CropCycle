# Rule database: decisions, sources and limits

Owner area: `src/data/crops.json`, `rotations.json`, `diseases.json`, `markets.json`, `test/data.test.ts`.
Written 2026-11-12. Counts: **49 crops, 29 rotation rules, 70 disease/pest/nutrient rules, 24 destination markets.**
`npx tsx --test test/data.test.ts` passes (15 tests) and `npx tsc --noEmit` is clean.

Read this before trusting a number: the data is a **rule database for a decision aid, not agronomic advice**. Where a value
is a judgement rather than a published figure, this file says so.

## 1. Where the data came from

### ECOCROP (temperature, rainfall, pH, soil texture, cycle length)
- The FAO ECOCROP web app (`ecocrop.review.fao.org`) redirects to a Google sign-in page and the old host (`ecocrop.fao.org`) returned 503, so
  I did not use either. I did not find a working GAEZ page for per-crop parameters.
- I used the open mirror in the R package **Recocrop**: `inst/parameters/ecocrop.rds` in <https://github.com/cropmodels/Recocrop>
  (1,710 ECOCROP rows, read with the Python package `pyreadr`). This is real ECOCROP data, not a re-estimate. Every crop's `sources` starts with that repository URL.
  The dismo copy (`data/ECOcrops.RData`) was downloaded but not needed.
- Mapping to the schema (ECOCROP column -> field):
  `TMIN, TOPMN, TOPMX, TMAX` -> `temp_abs_min, temp_opt_min, temp_opt_max, temp_abs_max`;
  `RMIN, ROPMN, ROPMX, RMAX` -> `rain_abs_min, rain_opt_min, rain_opt_max, rain_abs_max`;
  `PHMIN, PHOPMN, PHOPMX, PHMAX` -> `ph_abs_min, ph_opt_min, ph_opt_max, ph_abs_max`;
  `GMIN, GMAX` -> `cycle_days_min, cycle_days_max`;
  `TEXT` (optimal texture codes) -> `soil_textures` (`L`=light, `M`=medium, `H`=heavy, `O`=organic, `W` (wide) = light+medium+heavy).
  I used the *optimal* texture list, not the wider "absolute" one (`TEXTR`), so a crop's list is where it does best, not everywhere it survives.
  `FAMNAME` was replaced with the current family name (Gramineae -> Poaceae, Cruciferae -> Brassicaceae, Umbelliferae -> Apiaceae, Leguminosae -> Fabaceae, Compositae -> Asteraceae, Alliaceae -> Amaryllidaceae, and so on).
- ECOCROP has several rows for some species (cultivar groups). I picked one row per crop, shown in the table in section 2.
- ECOCROP fields not in the schema (killing temperature, photoperiod, salinity, depth, drainage, fertility) are not used.

### Non-ECOCROP sources
- **Growing degree days**: base temperatures for corn (10 C), wheat (0 C), barley (0 C), canola (5 C) and sunflower (6.7 C) are confirmed against the NDSU NDAWN
  pages cited in each crop's `sources`. Soybean uses the corn thresholds on the same site. **The totals to maturity are central textbook values that I rounded, not numbers copied from a table**
  (the NDAWN tables stop before maturity and are in a different unit mix). All other bases and totals are textbook values; see "Low-confidence values" below.
- **Stages**: names and descriptions are standard growth-stage schemes (Zadoks/Feekes for cereals, VE-R8 for soybean, BBCH-style for others); `gdd_fraction` is the share of `gdd_to_maturity` at which a stage starts.
  FAO Irrigation and Drainage Paper 56 (`x0490e0b.htm`, stage lengths) is cited for crops it covers; it gives day lengths, which I converted to GDD fractions by judgement.
- **Diseases**: University of California IPM pages (`ipm.ucanr.edu`), PlantVillage (Penn State) topic pages, EPPO Global Database pages, IRRI Rice Knowledge Bank, K-State, NDSU, Manitoba, PestNet and FAO documents, all listed per rule.
  I checked that every URL resolves (section 6) and that every EPPO code matches the pathogen name (the page title). I did not read each page in full; remedies are standard plant-pathology practice
  and were cross-checked against search summaries of extension material for the nutrient disorders, groundnut leaf spot, wheat head blight, bean angular leaf spot, fall armyworm and rice zinc.
- **PlantVillage labels** were copied from the 38 class folders of the dataset repository <https://github.com/spMohanty/PlantVillage-Dataset> (`raw/color`), not typed from memory.
  Note the quirks: `Corn_(maize)___Cercospora_leaf_spot Gray_leaf_spot` and `Tomato___Spider_mites Two-spotted_spider_mite` contain a space; `Corn_(maize)___Common_rust_` ends in an underscore.
- **Rotations**: extension and review sources named per rule (K-State, UNL, UC IPM, SARE, WSU, CSIRO meta-analysis, APS, Nature Food, CGIAR).
- **Markets**: US Commerce Dept. Country Commercial Guides (`trade.gov`) plus the regulator's own site where one answered (FDA, GACC, MHLW, MAQIS, JAKIM, EU Access2Markets and the EU pesticide MRL page, gov.uk, FSSAI, SENASICA, MAPA), and the IPPC page for ISPM 15.

## 2. ECOCROP row used and GDD base/total per crop

| crop id | ECOCROP row used | GDD base / total to maturity (C-days) |
|---|---|---|
| `wheat` | Wheat, common | Triticum aestivum L. (ECOCROP CODE 8) | 0 C / 1800 |
| `rice` | Rice, paddy (Indica) | Oryza sativa L. s. indica (ECOCROP CODE 4) | 10 C / 2000 |
| `maize` | Maize | Zea mays L. s. mays (ECOCROP CODE 2) | 10 C / 1500 |
| `barley` | Barley | Hordeum vulgare L. (ECOCROP CODE 9) | 0 C / 1500 |
| `sorghum` | Sorghum (med. altitude) | Sorghum bicolor (L.) Moench (ECOCROP CODE 1219) | 10 C / 1600 |
| `pearl_millet` | Pearl millet | Pennisetum glaucum (L)R.Br. (ECOCROP CODE 195) | 10 C / 1400 |
| `oats` | Oats | Avena sativa L. (ECOCROP CODE 16) | 0 C / 1500 |
| `soybean` | Soyabean | Glycine max (L.) Merrill (ECOCROP CODE 7) | 10 C / 1400 |
| `chickpea` | Chick pea | Cicer arietinum L. (ECOCROP CODE 52) | 5 C / 1500 |
| `lentil` | Lentil | Lens culinaris Medikus (ECOCROP CODE 56) | 5 C / 1300 |
| `pigeon_pea` | Pigeon Pea | Cajanus cajan (L.) Mill ssp (ECOCROP CODE 71) | 10 C / 2500 |
| `mung_bean` | Mung bean | Vigna radiata (L.) Wilczek (ECOCROP CODE 113) | 10 C / 1100 |
| `groundnut` | Groundnut | Arachis hypogaea L. (ECOCROP CODE 24) | 10 C / 2000 |
| `common_bean` | Bean, Common | Phaseolus vulgaris L. (ECOCROP CODE 61) | 10 C / 1200 |
| `cowpea` | Cowpea | Vigna unguiculata unguic. L (ECOCROP CODE 30) | 10 C / 1400 |
| `field_pea` | Pea | Pisum sativum L. (ECOCROP CODE 48) | 0 C / 1300 |
| `mustard_rapeseed` | Swede rap | Brassica napus L. (ECOCROP CODE 89) | 5 C / 1200 |
| `sunflower` | Sunflower | Helianthus annuus L v macro (ECOCROP CODE 46) | 6.7 C / 1800 |
| `sesame` | Sesame seed | Sesamum indicum L. (ECOCROP CODE 23) | 10 C / 1800 |
| `cotton` | Cotton, American upland | Gossypium hirsutum L. (ECOCROP CODE 35) | 15.6 C / 1500 |
| `sugarcane` | Sugarcane | Saccharum officinarum L. (ECOCROP CODE 10) | 16 C / 3200 |
| `potato` | Potato | Solanum tuberosum L. (ECOCROP CODE 1) | 7 C / 1500 |
| `cassava` | Cassava | Manihot esculenta Crantz. (ECOCROP CODE 5) | 12 C / 3800 |
| `sweet_potato` | Sweet potato | Ipomoea batatas (L.) Lam. (ECOCROP CODE 22) | 15 C / 1200 |
| `tomato` | Tomato | Lycopersicon esculentum M. (ECOCROP CODE 17) | 10 C / 1300 |
| `onion` | Onion | Allium cepa L. v cepa (ECOCROP CODE 27) | 5 C / 1500 |
| `cabbage` | Cabbage | Brassica oleracea L.v capi. (ECOCROP CODE 41) | 5 C / 1100 |
| `chili_pepper` | Sweet pepper | Capsicum annuum L. (ECOCROP CODE 33) | 10 C / 1500 |
| `okra` | Okra, lady fingers | Abelmoschus esculentus (L.) (ECOCROP CODE 34) | 12 C / 1100 |
| `carrot` | Carrot | Daucus carota L. (ECOCROP CODE 62) | 4 C / 1200 |
| `garlic` | Garlic | Allium sativum L. (ECOCROP CODE 220) | 5 C / 1400 |
| `banana` | Banana | Musa acuminata Colla (ECOCROP CODE 15) | 14 C / 3300 |
| `mango` | Mango | Mangifera indica L. (ECOCROP CODE 53) | 10 C / 1800 |
| `grape` | European wine grape | Vitis vinifera L. (ECOCROP CODE 3) | 10 C / 1500 |
| `apple` | Apple | Malus domestica Borkh. (ECOCROP CODE 1697) | 5 C / 1700 |
| `orange` | Sweet orange | Citrus sinensis (L.) Osbeck (ECOCROP CODE 19) | 13 C / 2800 |
| `coffee_arabica` | Coffee arabica | Coffea arabica L. (ECOCROP CODE 12) | 10 C / 2400 |
| `tea` | Tea | Camellia sinensis (L) O.K. (ECOCROP CODE 11) | 12.5 C / 3000 |
| `turmeric` | Tumeric * | Curcuma domestica Val. (ECOCROP CODE 716) | 15 C / 3000 |
| `ginger` | Ginger | Zingiber officinale Rosc. (ECOCROP CODE 364) | 15 C / 3000 |
| `alfalfa` | Alfalfa | Medicago sativa L. (ECOCROP CODE 40) | 5 C / 1800 |
| `berseem` | Egyptian clover * | Trifolium alexandrinum L. (ECOCROP CODE 638) | 5 C / 1700 |
| `sunn_hemp` | Sunn hemp | Crotalaria juncea L. (ECOCROP CODE 86) | 10 C / 1400 |
| `vetch` | Woolypod vetch | Vicia villosa Roth (ECOCROP CODE 767) | 4 C / 1300 |
| `buckwheat` | Common buckwheat * | Fagopyrum esculentum Moench (ECOCROP CODE 444) | 5 C / 1100 |
| `peach` | Peach | Prunus persica (L.) Batsch (ECOCROP CODE 96) | 5 C / 1700 |
| `squash` | Vegetable marrow | Cucurbita pepo L. (ECOCROP CODE 168) | 10 C / 1100 |
| `strawberry` | Garden strawberry | Fragaria x ananassa (D.) G. (ECOCROP CODE 88) | 5 C / 1500 |
| `cherry` | Cherry, Sweet | Prunus avium L. (ECOCROP CODE 97) | 4 C / 750 |

## 3. Values not taken from ECOCROP

These fields are **not** ECOCROP for any crop. They are textbook or judgement values.

**A. Adjusted from ECOCROP**
- `rice`: `temp_abs_min` 10 (the indica value is 16) and `temp_opt_min` 20 (the indica value is 25). Both lowered to the japonica value so temperate rice (Japan, Korea, northern China) is not rejected. The rest of the row is ECOCROP indica paddy.
- `cycle_days_min/max` narrowed to the typical single-season range because the ECOCROP range mixes spring/winter types, highland landraces and perennial habit (a planner using the midpoint would be wrong):
  `maize` 65-365 -> 90-150; `sorghum` 90-300 -> 90-180; `oats` 110-270 -> 100-200; `pigeon_pea` 90-365 -> 120-260; `common_bean` 50-270 -> 60-150;
  `cowpea` 60-240 -> 60-150; `mustard_rapeseed` 85-340 -> 90-180 (spring/rabi types; winter rapeseed needs far longer); `sesame` 40-180 -> 80-140.
  All other crops keep the ECOCROP cycle range, including wide ones (wheat 90-250, barley 90-240, lentil 70-240, berseem 90-270), which cover both spring and winter types.

**B. Fields with no ECOCROP counterpart (all crops)**
- `gdd_base_c`, `gdd_to_maturity`, `stages`, `nitrogen_fixer`, `frost_tolerant`, `drought_tolerance`, `waterlogging_tolerance`, `ozone_sensitivity`, `intercrops`, `key_pests`,
  `typical_yield_t_ha`, `hs_code`, `shipping`, `shelf_life_days`.
- `nitrogen_fixer` is true exactly for Fabaceae (the test checks this).
- `frost_tolerant` means "survives a hard frost, below about -4 C, at some stage" (winter-hardy cereals, brassicas, alliums, carrot, hardy forages, dormant fruit trees). Frost-prone at flowering does not count. Chickpea, lentil, sunflower, mango and tea are set false on purpose (conservative).
- `drought_tolerance`, `waterlogging_tolerance`: my judgement from ECOCROP rainfall range, rooting depth and common agronomy knowledge.
- `ozone_sensitivity`: **lowest-confidence qualitative field.** Based on the relative-sensitivity ranking in the ozone-crop literature (wheat, soybean, cotton, bean, onion, potato, mung bean high; maize, sorghum, millet, sugarcane, cassava low).
  Crops without a clear published ranking (spices, forage, many fruits and vegetables) were set to `medium` or `low` by judgement. I did not cite a paper per crop; no URL is given for this field.
- `intercrops`: well-known cereal-legume, legume-cash-crop and cover-crop pairings (e.g. maize-bean-squash, sorghum-pigeon pea, banana-coffee, onion-carrot). Not exhaustive and not tested against local trials.

**C. Low-confidence values (textbook, could not confirm in the time available)**
- GDD base or total: `sugarcane` (16 C / 3200), `cassava` (12 / 3800), `sweet_potato` (15 / 1200), `tea` (12.5 / 3000), `turmeric` and `ginger` (15 / 3000), `banana` (14 / 3300), `mango` (10 / 1800),
  `coffee_arabica` (10 / 2400), `orange` (13 / 2800), `apple` (5 / 1700), `grape` (10 / 1500), `peach` (5 / 1700), `cherry` (4 / 750), `strawberry` (5 / 1500), `alfalfa` (5 / 1800), `berseem` (5 / 1700),
  `sunn_hemp` (10 / 1400), `vetch` (4 / 1300), `buckwheat` (5 / 1100), `pigeon_pea`, `sesame`, `chickpea`, `lentil`, `field_pea`, `mung_bean`, `cowpea`, `groundnut`, `common_bean`, `okra`, `squash`, `chili_pepper`, `tomato`, `onion`, `garlic`, `carrot`, `cabbage`, `potato`.
  Treat the totals as +/- 20 percent; cultivar maturity group moves them more (maize hybrids span about 1200-1700, soybean maturity groups about 1100-1800).
- **Perennial and tree crops** (`banana`, `mango`, `grape`, `apple`, `orange`, `coffee_arabica`, `tea`, `peach`, `cherry`, `strawberry`, `turmeric`, `ginger`, `alfalfa`, `berseem`): `gdd_to_maturity` is one annual production cycle
  (bloom or flowering to harvest, or a full ratoon/cutting cycle), while `cycle_days_*` stays the ECOCROP value. The two do not match for `grape`, `apple`, `peach`, `strawberry` and `cherry` (GDD implies a shorter period than `cycle_days`);
  the test only checks the loose bound that GDD at the optimum temperature implies 20-1200 days.
- `typical_yield_t_ha`: world-average orders of magnitude from my recollection of FAOSTAT, **not fetched**. The unit is the harvested product as FAOSTAT reports it, not the HS-code product:
  paddy rice, seed cotton, sugar cane stalks, fresh fruit and vegetables, dried chilli, dry-matter hay for alfalfa and berseem, biomass for sunn hemp and vetch.
- `hs_code`: from my knowledge of the Harmonized System, **not checked against the WCO tables**. Chosen forms: milled rice 100630; `chili_pepper` dried 090421; `ginger` 091011; `turmeric` 091030;
  `cassava` 071410 (roots, chips and pellets); sugarcane is traded as raw sugar 170114, not cane; cotton as lint 520100; `mustard_rapeseed` 120510 (mustard seed is 120750);
  `sunn_hemp`, `vetch` 120929 (forage seed), because cover crops have no commodity market; `alfalfa` and `berseem` 121490 (hay).
- `shipping`, `shelf_life_days`: judgement from cold-chain practice. `chili_pepper`, `ginger`, `turmeric` and `cassava` describe the dried or chipped form (fresh cassava lasts days, fresh chilli two weeks).
  Onion, garlic, potato and sweet potato are `reefer` (ventilated or cool containers) though they are not strictly perishable.

## 4. Rotation rules: how they are meant to be used

- `previous` and `next` use any of `family`, `id`, `category`, `nitrogen_fixer`; **all given fields must match** the crop.
- Rules **add up**. For example legume then vegetable matches both `legume_before_vegetable` (+5) and, if the legume was a cover crop, `cover_legume_before_vegetable` (+5).
  `rice_to_wheat_system` and `wheat_to_rice_system` (+8) intentionally cancel the `cereal_after_cereal` penalty (-8): rice-wheat is accepted practice but the system still wears soil down (note in the reason).
  The planner should clamp the total effect (I suggest -30 to +20) before adding it to the 0-100 score.
- The effects are my judgement of direction and rough size. Sources describe that legumes help the next cereal, or that Solanaceae after Solanaceae gets more disease; none of them gives a "points" figure.
  Per rule, effects are in -22..+12.
- "Deep-rooted after shallow-rooted" cannot be expressed by the schema (no root-depth field), so I approximated it with two rules: any vegetable before `sunflower` or `pigeon_pea` (+5 each).
- Wheat after a legume gets the same +12 as maize in the data, but Kansas State notes that wheat straight after soybean gets little nitrogen credit; the +12 is the average case.
- Replant disease (`rosaceae_replant`) matches fruit trees and strawberry; the family rule also hits apple after cherry and similar.
- Missing: rotations for perennials other than replant, fallow, green-manure timing and anything about weeds.

## 5. Disease rules

- **70 entries**. All 26 non-healthy PlantVillage classes are covered (the test checks the labels character for character). The 12 `*___healthy` classes have **no** rule on purpose: a classifier consumer should treat a `___healthy` label as `healthy: true`.
- Pepper: PlantVillage `Pepper,_bell___Bacterial_spot` is mapped to the crop `chili_pepper` because the species (*Capsicum annuum*) is the same crop entry. Cherry: `cherry` uses the sweet cherry ECOCROP row; PlantVillage's class covers sour and sweet.
- Non-PlantVillage entries have **descriptive keyword** `classifier_labels` (lowercase names and pathogen names) for text matching of a vision-language model's output, not exact classifier classes. Some entries (late blight, nutrient disorders) have empty labels because no class exists.
- `favoured_by` thresholds are textbook ranges from the cited sources (late blight 10-25 C, humid, wet leaves). They are windows for an early warning, not predictions: wetness and humidity are booleans that the monitor stage has to infer from forecast data.
  Five entries have `{}` because no weather pattern drives them (tomato mosaic virus, grape esca, and the three soil nutrient disorders).
  `citrus greening` (20-32 C) and `fusarium wilt of banana` (22-32 C) are vector/soil driven; their windows are weak proxies.
- **Remedies**: cultural first, then biological, then chemical **by active-ingredient class**. No dose rates or product names appear (the test rejects amounts and per-hectare rates). Every non-empty chemical list ends with "follow the local product label, check registration, respect the pre-harvest interval" (the test enforces this).
  Viruses and some bacteria have no chemical cure and say so.
- **Registration varies by country**: some classes listed are withdrawn or restricted in places (mancozeb and chlorothalonil are no longer authorised in the EU; copper is limited in organic and some regions; neonicotinoids are restricted in the EU).
  The rule database names classes, not products. The farmer must check what is registered locally.
- `severity` is subjective (yield or quality loss potential if untreated in a susceptible crop), not a measured figure. 41 high, 28 medium, 1 low.
- Coverage by crop: strongest for tomato, potato, apple, grape, maize, rice, wheat; thinner for pulses, spices and forage. No disease rule yet (their `key_pests` lists still drive news searches): barley, sorghum, pearl millet, oats, lentil, cowpea, field pea, sunflower, sesame, carrot, garlic, turmeric, alfalfa, berseem, sunn hemp, vetch, buckwheat.
- Remedies are general guidance and are not a substitute for a local agronomist or the product label.

## 6. Markets

- **24 entries**, two for the United States (`Los Angeles` west coast, `New York` east coast) because the brief named both, so **`country` is not unique**: the key is `country` + `port`. The test checks that pair.
- `imports` lists crop ids and a few categories (`fruit`, `vegetable`, `oilseed`, `spice`, `beverage`) the market is known to buy in volume. It is my judgement of broad trade patterns, **not built from UN Comtrade or customs data**;
  small-volume entries exist where the test needed a destination (e.g. `pearl_millet` at Jebel Ali and Rotterdam, `cowpea`, `oats`). Treat the list as "plausible destination", not "ranked by volume".
- `requirements` are plain-language summaries of the rules named in the cited pages: phytosanitary certificate, EU maximum residue levels and TRACES pre-notification, US FDA Prior Notice (8 h sea, 4 h air/rail, 2 h road) and APHIS approval, China GACC registration,
  Japan and Korea positive-list residue systems, Gulf and Indonesian halal rules, Egypt's Nafeza ACID number (48 h) and 50 percent shelf-life rule, and ISPM 15 for wood packaging.
  Import rules change often (Egypt, Indonesia, India, Kenya and Turkey especially, where duties, quotas and permits move at short notice). They were summarised from the cited pages and search summaries and not confirmed with a customs broker.
- Port names were chosen as ones Telegraph port intents are likely to accept (`Jebel Ali`, `Ho Chi Minh City`, `Port Klang`); I did not test them against `LIVE_PORT_CONGESTION_GENERAL`.
- `India` is Mundra only; Nhava Sheva (JNPT) is the larger container port.

## 7. Source URL check

Every URL in the four files was requested once with `curl` on 2026-11-12. Results: all returned HTTP 200 except the following, which are not broken in practice:
- `https://ippc.int/publications/640/` (ISPM 15): the host did not answer from this machine. URL came from a web-search result.
- `https://www.fda.gov/industry/fda-import-process/prior-notice-imported-foods`: curl got 404 (bot filter), but the page opened in a normal fetch.
- `https://www.aphis.usda.gov/plant-imports`, `https://doi.org/10.1071/CP14252` (CSIRO break-crop meta-analysis), `https://www.mdpi.com/2073-4395/9/10/567` (continuous maize penalty): HTTP 403 to curl (bot filter), real pages found by search.
- The IRRI Rice Knowledge Bank (`http://www.knowledgebank.irri.org/...`) did not answer in two earlier probes from this machine and answered 200 in the final check; they came from search results.
- On the last pass `ndawn.ndsu.nodak.edu` (corn and barley pages) answered 000 and the EU MRL page answered 502; both answered 200 on the passes before, so these are transient.
A 200 response proves the page exists, not that every sentence of a rule is on that page.

## 8. Things I tried that did not work
- `ecocrop.review.fao.org` (Google sign-in wall), `ecocrop.fao.org` (503), FAO crop-information pages at the old `/land-water/.../crop-information/` path (404, moved).
- Hugging Face model configs and a Springer table for PlantVillage labels (blocked); I used the dataset's GitHub folder listing instead.
- `extension.umn.edu`, `extension.okstate.edu`, `plantwise*`, `cabidigitallibrary.org` return 403 to scripts; I did not cite CABI datasheets because I could not confirm their numeric IDs.
- PlantVillage has no topic pages for cherry, cassava, cabbage, chickpea, groundnut, common bean, millet or mung bean, so those rules cite other sources.
- No per-crop GDD tables were available for most crops; totals are textbook.

## 9. Limitations a user should know
- **Cultivar and type differences**: ECOCROP is one generic row per species. Maize hybrids, rice groups (indica/japonica), winter vs spring wheat and barley, early vs late pigeon pea, wine vs table grape and so on differ materially. The ranges are screening values, not variety recommendations.
- **Rainfall is per crop cycle for annual crops, annual for perennials.** FAO describes ECOCROP rainfall as an annual figure and Recocrop applies it to the growing season; for crops whose cycle is under a year the number is a seasonal total including irrigation. Do not compare it with annual rainfall at a site without checking the cycle length.
- **Temperature** is mean air temperature over the growing season. ECOCROP's absolute maximum for some crops is not a mean (maize 47 C); it simply never binds.
- **GDD** assumes the simple daily mean minus base method with no upper cutoff. NDAWN caps corn at 30 C; the planner may want to do the same.
- **Soil**: only texture and pH are in the schema; salinity, depth, drainage and fertility are not scored.
- **Photoperiod, altitude, vernalisation hours, chill hours and wind** are not in the schema, but decide whether many crops (potato, onion, garlic, soybean, sesame, apple, peach, cherry) perform at a site.
- Rotation effects, ozone sensitivity, drought and waterlogging levels, severity, intercrop lists and market import lists are judgements (section 3, 4, 6).
- Disease and market text is general guidance and not a substitute for a local agronomist, the product label, the plant protection service or a customs broker.

## 10. Things the other developers should know
- `crops.json` uses modern family names (`Poaceae`, `Fabaceae`, ...). Rotation rules use the same strings.
- `soil_textures` may include `organic`; map SoilGrids classes to light/medium/heavy before matching.
- Ids: `chili_pepper` (not `chili`), `mustard_rapeseed`, `coffee_arabica`, `orange`, `pearl_millet`, `sunn_hemp`, `vetch` (hairy vetch), `buckwheat` (a catch crop; category `cover`).
- `typical_yield_t_ha` is not in the HS-code unit (section 3). Do not multiply it straight into the sell stage's `quantity_kg` for cotton, sugarcane, rice or chilli without converting.
- Rule stacking and the PlantVillage `healthy` classes: see sections 4 and 5.
- The JSON files were produced by a script from the ECOCROP table plus a hand-written spec; the script lived in the session scratch folder and is not part of the repository. The JSON is the source of truth from here on: edit it directly and run the data test.
