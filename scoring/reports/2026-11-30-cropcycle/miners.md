# Miner scorecard

Node http://13.237.89.59:7148, epoch 81, generated 2026-11-29T19:17:22.523Z. Rubric: `scoring/rubrics/miners.md`. Scores cover the measurable 75 of 100 points (integration/docs 5 and growth 20 need a human judge); "/100" rescales them.

## Routing verdicts for the app

| Intent | Verdict | Why | Serving / ranked | Top miner (score) |
|---|---|---|---:|---|
| `AIR_QUALITY_INDEX_GENERAL` | **SKIP_PAID** | 0 of 5 paid answers passed the app's checks | 24 / 5 | txlens (0.1924) |
| `CHAT_COMPLETION_GENERAL` | **SKIP_PAID** | top network score 0.1816 and 0/2 usable | 19 / 12 | chat-hn-best (0.1816) |
| `CURRENCY_EXCHANGE_CONVERT` | **PROBE** | intent is not ranked this epoch, so routing can pick any miner; 5/5 usable so far | 26 / 0 | unranked |
| `LAND_WATER_CHECK` | **NO_SUPPLY** | no active miner lists this intent; asks cannot be served (check the name, or propose the intent) | 0 / 0 | unranked |
| `LIVE_PORT_CONGESTION_GENERAL` | **SKIP_PAID** | 0 of 5 paid answers passed the app's checks | 17 / 9 | chainsight-oracle (0.1413) |
| `NEWS_SEARCH_GENERAL` | **SKIP_PAID** | 0 of 3 paid answers passed the app's checks | 22 / 18 | a1-preflight (0.2098) |
| `RESEARCH_QUERY_GENERAL` | **SKIP_PAID** | 0 of 3 paid answers passed the app's checks | 33 / 12 | rq-hn (0.1739) |
| `SATELLITE_IMAGERY_ANALYSIS_GENERAL` | **SKIP_PAID** | 0 of 3 paid answers passed the app's checks | 16 / 13 | chainsight-oracle (0.2047) |
| `SEASONAL_CLIMATE_NORMAL` | **NO_SUPPLY** | no active miner lists this intent; asks cannot be served (check the name, or propose the intent) | 0 / 0 | unranked |
| `SHIPMENT_DELAY_RISK_GENERAL` | **PROBE** | top network score 0.2344, 5/5 usable | 16 / 8 | chainsight-oracle (0.2344) |
| `SHIP_RATE_ETA_GENERAL` | **PROBE** | top network score 0.1958, 5/5 usable | 21 / 9 | txlens (0.1958) |
| `SOIL_PROPERTY_LOOKUP` | **NO_SUPPLY** | no active miner lists this intent; asks cannot be served (check the name, or propose the intent) | 0 / 0 | unranked |
| `STORM_ALERT_GENERAL` | **SKIP_PAID** | 0 of 5 paid answers passed the app's checks | 22 / 14 | txlens (0.2257) |
| `TRADE_FLOW_IMPORTS` | **NO_SUPPLY** | no active miner lists this intent; asks cannot be served (check the name, or propose the intent) | 0 / 0 | unranked |
| `WEATHER_CHECK_TEMPERATURE` | **PAY** | top network score 1, 2/2 usable | 36 / 23 | wx-openmeteo (1) |
| `WEATHER_DAILY_DETAIL` | **NO_SUPPLY** | no active miner lists this intent; asks cannot be served (check the name, or propose the intent) | 0 / 0 | unranked |
| `WEATHER_FORECAST_GENERAL` | **PROBE** | top network score 0.2178, 4/5 usable | 29 / 16 | txlens (0.2178) |
| `WEATHER_HISTORY_DAILY` | **NO_SUPPLY** | no active miner lists this intent; asks cannot be served (check the name, or propose the intent) | 0 / 0 | unranked |
| `WEB_SEARCH_GENERAL` | **SKIP_PAID** | 0 of 7 paid answers passed the app's checks | 30 / 22 | chainsight-search-node (0.1739) |

## Miners the app used, or would be routed to (top 3)

### AIR_QUALITY_INDEX_GENERAL

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| txlens | 1 | 0.1924 | - | - | 6.7 | 12.5 | 10 | 0 | 3.8 | 33 | 44 | quality 6.7 < 24 minimum; generalist (136 intents) |
| verireceipt | 2 | 0.1441 | - | - | 5 | 12.5 | 10 | 0 | 3.8 | 31.3 | 42 | quality 5.0 < 24 minimum; generalist (59 intents) |
| chainsight-oracle | 3 | 0.1288 | 0/5 | 26329 | 3.2 | 15 | 10 | 0 | 2.5 | 30.7 | 41 | quality 3.2 < 24 minimum; 0/5 paid answers usable; generalist (128 intents) |

Why the app rejected answers: `answer came back raw, not in the intent's shape`

### CHAT_COMPLETION_GENERAL

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| txlens | 3 | 0.173 | 0/1 | 64337 | 6.1 | 15 | 10 | 0 | 2.5 | 33.6 | 45 | quality 6.1 < 24 minimum; generalist (136 intents) |
| a1-preflight | 2 | 0.1744 | - | - | 6.1 | 12.5 | 10 | 0 | 3.8 | 32.4 | 43 | quality 6.1 < 24 minimum; generalist (136 intents) |
| chat-hn-best | 1 | 0.1816 | - | - | 6.4 | 12.5 | 5.5 | 0 | 3.8 | 28.1 | 37 | quality 6.4 < 24 minimum |
| livecert | 9 | 0.1198 | 0/1 | 53540 | 4.2 | 15 | 5 | 0 | 2.5 | 26.7 | 36 | quality 4.2 < 24 minimum; generalist (44 intents) |

Why the app rejected answers: `answer came back raw, not in the intent's shape`, `fields not ok: reply=missing`

### CURRENCY_EXCHANGE_CONVERT

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| a1-preflight | - | - | 2/2 | 28257 | 35 | 10 | 5 | 4 | 2.5 | 56.5 | 75 | not ranked on this intent: quality from 2 app check(s) only; generalist (136 intents) |
| finwire-currency-exchange | - | - | 3/3 | 23020 | 35 | 10 | 0 | 6 | 2.5 | 53.5 | 71 | not ranked on this intent: quality from 3 app check(s) only |

### LIVE_PORT_CONGESTION_GENERAL

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| chainsight-oracle | 1 | 0.1413 | - | - | 4.9 | 12.5 | 10 | 0 | 3.8 | 31.2 | 42 | quality 4.9 < 24 minimum; generalist (128 intents) |
| a1-preflight | 3 | 0.1239 | - | - | 4.3 | 12.5 | 10 | 0 | 3.8 | 30.6 | 41 | quality 4.3 < 24 minimum; generalist (136 intents) |
| port-digit-loc | 2 | 0.13 | - | - | 4.6 | 12.5 | 5.5 | 0 | 3.8 | 26.3 | 35 | quality 4.5 < 24 minimum |
| txlens | 4 | 0.104 | 0/5 | 15015 | 2.5 | 15 | 5 | 0 | 3.2 | 25.8 | 34 | quality 2.5 < 24 minimum; 0/5 paid answers usable; generalist (136 intents) |

Why the app rejected answers: `fields not ok: wait_hours=missing, congestion_level=missing`

### NEWS_SEARCH_GENERAL

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| a1-preflight | 1 | 0.2098 | - | - | 7.3 | 12.5 | 10 | 0 | 3.8 | 33.6 | 45 | quality 7.3 < 24 minimum; generalist (136 intents) |
| sentinel-risk-oracle | 2 | 0.1791 | - | - | 6.3 | 12.5 | 10 | 0 | 3.8 | 32.5 | 43 | quality 6.3 < 24 minimum |
| newswire-search | 3 | 0.1718 | - | - | 6 | 12.5 | 5.5 | 0 | 3.8 | 27.8 | 37 | quality 6.0 < 24 minimum |
| nsearch-spaceflight-reports | 7 | 0.1441 | 0/3 | 19854 | 3.5 | 15 | 0.5 | 0 | 2.5 | 21.6 | 29 | quality 3.5 < 24 minimum; 0/3 paid answers usable |

Why the app rejected answers: `fields not ok: answer=missing`

### RESEARCH_QUERY_GENERAL

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| txlens | 2 | 0.1735 | - | - | 6.1 | 12.5 | 10 | 0 | 3.8 | 32.3 | 43 | quality 6.1 < 24 minimum; generalist (136 intents) |
| livecert | 3 | 0.1573 | - | - | 5.5 | 12.5 | 10 | 0 | 3.8 | 31.8 | 42 | quality 5.5 < 24 minimum; generalist (44 intents) |
| rq-hn | 1 | 0.1739 | - | - | 6.1 | 12.5 | 5.5 | 0 | 3.8 | 27.8 | 37 | quality 6.1 < 24 minimum |
| rq-fedreg | 12 | 0.0747 | 0/3 | 17314 | 1.8 | 15 | 0.5 | 0 | 2.9 | 20.2 | 27 | quality 1.8 < 24 minimum; 0/3 paid answers usable |

Why the app rejected answers: `fields not ok: answer=missing`

### SATELLITE_IMAGERY_ANALYSIS_GENERAL

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| chainsight-oracle | 1 | 0.2047 | 0/3 | 24691 | 5 | 15 | 10 | 0 | 2.5 | 32.5 | 43 | quality 5.0 < 24 minimum; 0/3 paid answers usable; generalist (128 intents) |
| a1-preflight | 2 | 0.1758 | - | - | 6.2 | 12.5 | 10 | 0 | 3.8 | 32.4 | 43 | quality 6.2 < 24 minimum; generalist (136 intents) |
| sat-nasa-epic-enhanced | 3 | 0.1664 | - | - | 5.8 | 12.5 | 5.5 | 0 | 3.8 | 27.6 | 37 | quality 5.8 < 24 minimum |

Why the app rejected answers: `answer came back raw, not in the intent's shape`

### SHIPMENT_DELAY_RISK_GENERAL

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| a1-preflight | 5 | 0.1793 | 5/5 | 22123 | 14.9 | 15 | 5 | 10 | 2.5 | 47.4 | 63 | quality 14.9 < 24 minimum; generalist (136 intents) |
| chainsight-oracle | 1 | 0.2344 | - | - | 8.2 | 12.5 | 10 | 0 | 3.8 | 34.5 | 46 | quality 8.2 < 24 minimum; generalist (128 intents) |
| txlens | 2 | 0.2132 | - | - | 7.5 | 12.5 | 10 | 0 | 3.8 | 33.7 | 45 | quality 7.5 < 24 minimum; generalist (136 intents) |
| shipwire-shipment-delay-risk | 3 | 0.1951 | - | - | 6.8 | 12.5 | 5.5 | 0 | 3.8 | 28.6 | 38 | quality 6.8 < 24 minimum |

### SHIP_RATE_ETA_GENERAL

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| a1-preflight | 4 | 0.1403 | 5/5 | 16360 | 13.9 | 15 | 5 | 10 | 3 | 47 | 63 | quality 13.9 < 24 minimum; generalist (136 intents) |
| txlens | 1 | 0.1958 | - | - | 6.9 | 12.5 | 10 | 0 | 3.8 | 33.1 | 44 | quality 6.9 < 24 minimum; generalist (136 intents) |
| chainsight-oracle | 2 | 0.1891 | - | - | 6.6 | 12.5 | 10 | 0 | 3.8 | 32.9 | 44 | quality 6.6 < 24 minimum; generalist (128 intents) |
| sre-om | 3 | 0.1566 | - | - | 5.5 | 12.5 | 5.5 | 0 | 3.8 | 27.2 | 36 | quality 5.5 < 24 minimum |

### STORM_ALERT_GENERAL

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| txlens | 1 | 0.2257 | - | - | 7.9 | 12.5 | 10 | 0 | 3.8 | 34.1 | 46 | quality 7.9 < 24 minimum; generalist (136 intents) |
| storm-noaa-kp | 2 | 0.2046 | - | - | 7.2 | 12.5 | 5.5 | 0 | 3.8 | 28.9 | 39 | quality 7.2 < 24 minimum |
| storm-noaa-scales | 3 | 0.1816 | - | - | 6.4 | 12.5 | 5.5 | 0 | 3.8 | 28.1 | 37 | quality 6.4 < 24 minimum |
| storm-gdacs-tc | - | - | 0/5 | 26827 | 0 | 10 | 0 | 0 | 2.5 | 12.5 | 17 | quality 0.0 < 24 minimum; not ranked on this intent: quality from 5 app check(s) only; 0/5 paid answers usable |

Why the app rejected answers: `answer came back raw, not in the intent's shape`, `fields not ok: risk_score=unavailable, risk_level=unavailable`

### WEATHER_CHECK_TEMPERATURE

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| atlas-telegraph | 2 | 0.975 | - | - | 34.1 | 12.5 | 7.5 | 0 | 3.8 | 57.9 | 77 |  |
| wx-openmeteo | 1 | 1 | - | - | 35 | 12.5 | 5.5 | 0 | 3.8 | 56.8 | 76 |  |
| isobar-weather | 3 | 0.975 | - | - | 34.1 | 12.5 | 6 | 0 | 3.8 | 56.4 | 75 |  |
| zk-airtemp | 9 | 0.95 | 2/2 | 17638 | 33.3 | 15 | 0.5 | 4 | 2.8 | 55.6 | 74 |  |

### WEATHER_FORECAST_GENERAL

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| a1-preflight | 2 | 0.1627 | 4/4 | 30520 | 14.5 | 15 | 10 | 8 | 2.5 | 50 | 67 | quality 14.5 < 24 minimum; generalist (136 intents) |
| txlens | 1 | 0.2178 | - | - | 7.6 | 12.5 | 10 | 0 | 3.8 | 33.9 | 45 | quality 7.6 < 24 minimum; generalist (136 intents) |
| amanat-weather-risk | 3 | 0.1371 | - | - | 4.8 | 12.5 | 6.5 | 0 | 3.8 | 27.5 | 37 | quality 4.8 < 24 minimum |
| wxf-canada | - | - | 0/1 | 24467 | 0 | 10 | 0 | 0 | 2.5 | 12.5 | 17 | quality 0.0 < 24 minimum; not ranked on this intent: quality from 1 app check(s) only |

Why the app rejected answers: `answer came back raw, not in the intent's shape`

### WEB_SEARCH_GENERAL

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| chainsight-search-node | 1 | 0.1739 | - | - | 6.1 | 12.5 | 5.5 | 0 | 3.8 | 27.8 | 37 | quality 6.1 < 24 minimum |
| search-duckduckgo-ia | 2 | 0.1273 | - | - | 4.5 | 12.5 | 5.5 | 0 | 3.8 | 26.2 | 35 | quality 4.5 < 24 minimum |
| web-hn-front | 3 | 0.0928 | - | - | 3.2 | 12.5 | 5.5 | 0 | 3.8 | 25 | 33 | quality 3.2 < 24 minimum |
| sentinel-risk-oracle | 11 | 0 | 0/6 | 23851 | 0 | 15 | 5 | 0 | 2.5 | 22.5 | 30 | quality 0.0 < 24 minimum; 0/6 paid answers usable |
| web-crossref | 16 | 0 | 0/1 | 21690 | 0 | 15 | 0.5 | 0 | 2.5 | 18 | 24 | quality 0.0 < 24 minimum |

Why the app rejected answers: `answer came back raw, not in the intent's shape`

