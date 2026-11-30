# Miner scorecard

Node http://13.237.89.59:7148, epoch 89, generated 2026-11-30T21:04:32.714Z. Rubric: `scoring/rubrics/miners.md`. Scores cover the measurable 75 of 100 points (integration/docs 5 and growth 20 need a human judge); "/100" rescales them.

## Routing verdicts for the app

| Intent | Verdict | Why | Serving / ranked | Top miner (score) |
|---|---|---|---:|---|
| `AIR_QUALITY_INDEX_GENERAL` | **SKIP_PAID** | 0 of 5 paid answers passed the app's checks | 24 / 5 | txlens (0.1772) |
| `CHAT_COMPLETION_GENERAL` | **SKIP_PAID** | top network score 0.2198 and 0/2 usable | 19 / 13 | livecert (0.2198) |
| `CURRENCY_EXCHANGE_CONVERT` | **PAY** | top network score 1, 5/5 usable | 27 / 21 | a1-preflight (1) |
| `LAND_WATER_CHECK` | **NO_SUPPLY** | no active miner lists this intent; asks cannot be served (check the name, or propose the intent) | 0 / 0 | unranked |
| `LIVE_PORT_CONGESTION_GENERAL` | **SKIP_PAID** | 0 of 5 paid answers passed the app's checks | 17 / 8 | chainsight-oracle (0.1852) |
| `NEWS_SEARCH_GENERAL` | **SKIP_PAID** | 0 of 3 paid answers passed the app's checks | 22 / 18 | txlens (0.1976) |
| `RESEARCH_QUERY_GENERAL` | **SKIP_PAID** | 0 of 3 paid answers passed the app's checks | 33 / 13 | txlens (0.1705) |
| `SATELLITE_IMAGERY_ANALYSIS_GENERAL` | **SKIP_PAID** | 0 of 3 paid answers passed the app's checks | 16 / 12 | chainsight-oracle (0.2591) |
| `SEASONAL_CLIMATE_NORMAL` | **NO_SUPPLY** | no active miner lists this intent; asks cannot be served (check the name, or propose the intent) | 0 / 0 | unranked |
| `SHIPMENT_DELAY_RISK_GENERAL` | **PROBE** | top network score 0.2605, 5/5 usable | 16 / 7 | praman-compliance-miner (0.2605) |
| `SHIP_RATE_ETA_GENERAL` | **PROBE** | top network score 0.1844, 5/5 usable | 21 / 8 | txlens (0.1844) |
| `SOIL_PROPERTY_LOOKUP` | **NO_SUPPLY** | no active miner lists this intent; asks cannot be served (check the name, or propose the intent) | 0 / 0 | unranked |
| `STORM_ALERT_GENERAL` | **SKIP_PAID** | 0 of 5 paid answers passed the app's checks | 22 / 14 | storm-noaa-kp (0.2304) |
| `TRADE_FLOW_IMPORTS` | **NO_SUPPLY** | no active miner lists this intent; asks cannot be served (check the name, or propose the intent) | 0 / 0 | unranked |
| `WEATHER_CHECK_TEMPERATURE` | **PROBE** | intent is not ranked this epoch, so routing can pick any miner; 2/2 usable so far | 37 / 0 | unranked |
| `WEATHER_DAILY_DETAIL` | **NO_SUPPLY** | no active miner lists this intent; asks cannot be served (check the name, or propose the intent) | 0 / 0 | unranked |
| `WEATHER_FORECAST_GENERAL` | **PROBE** | top network score 0.2411, 4/5 usable | 29 / 14 | amanat-weather-risk (0.2411) |
| `WEATHER_HISTORY_DAILY` | **NO_SUPPLY** | no active miner lists this intent; asks cannot be served (check the name, or propose the intent) | 0 / 0 | unranked |
| `WEB_SEARCH_GENERAL` | **SKIP_PAID** | 0 of 7 paid answers passed the app's checks | 30 / 22 | chainsight-search-node (0.2048) |

## Miners the app used, or would be routed to (top 3)

### AIR_QUALITY_INDEX_GENERAL

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| txlens | 1 | 0.1772 | - | - | 6.2 | 12.5 | 10 | 0 | 3.8 | 32.5 | 43 | quality 6.2 < 24 minimum; generalist (136 intents) |
| verireceipt | 2 | 0.155 | - | - | 5.4 | 12.5 | 10 | 0 | 3.8 | 31.7 | 42 | quality 5.4 < 24 minimum; generalist (59 intents) |
| aq-metar | 3 | 0.13 | - | - | 4.6 | 12.5 | 5.5 | 0 | 3.8 | 26.3 | 35 | quality 4.5 < 24 minimum |
| chainsight-oracle | 4 | 0.1238 | 0/5 | 26329 | 3 | 15 | 5 | 0 | 2.5 | 25.5 | 34 | quality 3.0 < 24 minimum; 0/5 paid answers usable; generalist (128 intents) |

Why the app rejected answers: `answer came back raw, not in the intent's shape`

### CHAT_COMPLETION_GENERAL

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| livecert | 1 | 0.2198 | 0/1 | 53540 | 7.7 | 15 | 10 | 0 | 2.5 | 35.2 | 47 | quality 7.7 < 24 minimum; generalist (44 intents) |
| a1-preflight | 3 | 0.1572 | - | - | 5.5 | 12.5 | 10 | 0 | 3.8 | 31.8 | 42 | quality 5.5 < 24 minimum; generalist (136 intents) |
| chat-bbc | 2 | 0.174 | - | - | 6.1 | 12.5 | 5.5 | 0 | 3.8 | 27.8 | 37 | quality 6.1 < 24 minimum |
| txlens | 9 | 0.1192 | 0/1 | 64337 | 4.2 | 15 | 5 | 0 | 2.5 | 26.7 | 36 | quality 4.2 < 24 minimum; generalist (136 intents) |

Why the app rejected answers: `fields not ok: reply=missing`, `answer came back raw, not in the intent's shape`

### CURRENCY_EXCHANGE_CONVERT

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| a1-preflight | 1 | 1 | 2/2 | 28257 | 35 | 15 | 10 | 4 | 2.5 | 66.5 | 89 | generalist (136 intents) |
| finwire-currency-exchange | 2 | 1 | 3/3 | 23020 | 35 | 15 | 5.5 | 6 | 2.5 | 64 | 85 |  |
| livecert | 3 | 1 | - | - | 35 | 12.5 | 10 | 0 | 3.8 | 61.3 | 82 | generalist (44 intents) |

### LIVE_PORT_CONGESTION_GENERAL

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| chainsight-oracle | 1 | 0.1852 | - | - | 6.5 | 12.5 | 10 | 0 | 3.8 | 32.7 | 44 | quality 6.5 < 24 minimum; generalist (128 intents) |
| a1-preflight | 3 | 0.1309 | - | - | 4.6 | 12.5 | 10 | 0 | 3.8 | 30.8 | 41 | quality 4.6 < 24 minimum; generalist (136 intents) |
| port-digit-loc | 2 | 0.1362 | - | - | 4.8 | 12.5 | 5.5 | 0 | 3.8 | 26.5 | 35 | quality 4.8 < 24 minimum |
| txlens | 4 | 0.1041 | 0/5 | 15015 | 2.6 | 15 | 5 | 0 | 3.2 | 25.8 | 34 | quality 2.6 < 24 minimum; 0/5 paid answers usable; generalist (136 intents) |

Why the app rejected answers: `fields not ok: wait_hours=missing, congestion_level=missing`

### NEWS_SEARCH_GENERAL

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| txlens | 1 | 0.1976 | - | - | 6.9 | 12.5 | 10 | 0 | 3.8 | 33.2 | 44 | quality 6.9 < 24 minimum; generalist (136 intents) |
| sentinel-risk-oracle | 3 | 0.1897 | - | - | 6.6 | 12.5 | 10 | 0 | 3.8 | 32.9 | 44 | quality 6.6 < 24 minimum |
| nsearch-spaceflight | 2 | 0.1901 | - | - | 6.7 | 12.5 | 5.5 | 0 | 3.8 | 28.4 | 38 | quality 6.7 < 24 minimum |
| nsearch-spaceflight-reports | 7 | 0.1662 | 0/3 | 19854 | 4.1 | 15 | 0.5 | 0 | 2.5 | 22.1 | 29 | quality 4.1 < 24 minimum; 0/3 paid answers usable |

Why the app rejected answers: `fields not ok: answer=missing`

### RESEARCH_QUERY_GENERAL

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| txlens | 1 | 0.1705 | - | - | 6 | 12.5 | 10 | 0 | 3.8 | 32.2 | 43 | quality 6.0 < 24 minimum; generalist (136 intents) |
| livecert | 2 | 0.1617 | - | - | 5.7 | 12.5 | 10 | 0 | 3.8 | 31.9 | 43 | quality 5.7 < 24 minimum; generalist (44 intents) |
| rq-hn | 3 | 0.1515 | - | - | 5.3 | 12.5 | 5.5 | 0 | 3.8 | 27.1 | 36 | quality 5.3 < 24 minimum |
| rq-fedreg | 13 | 0.072 | 0/3 | 17314 | 1.8 | 15 | 0.5 | 0 | 2.9 | 20.2 | 27 | quality 1.8 < 24 minimum; 0/3 paid answers usable |

Why the app rejected answers: `fields not ok: answer=missing`

### SATELLITE_IMAGERY_ANALYSIS_GENERAL

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| chainsight-oracle | 1 | 0.2591 | 0/3 | 24691 | 6.3 | 15 | 10 | 0 | 2.5 | 33.8 | 45 | quality 6.3 < 24 minimum; 0/3 paid answers usable; generalist (128 intents) |
| a1-preflight | 2 | 0.1824 | - | - | 6.4 | 12.5 | 10 | 0 | 3.8 | 32.6 | 44 | quality 6.4 < 24 minimum; generalist (136 intents) |
| sat-nasa-epic-enhanced | 3 | 0.1802 | - | - | 6.3 | 12.5 | 5.5 | 0 | 3.8 | 28.1 | 37 | quality 6.3 < 24 minimum |

Why the app rejected answers: `answer came back raw, not in the intent's shape`

### SHIPMENT_DELAY_RISK_GENERAL

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| a1-preflight | 5 | 0.2008 | 5/5 | 22123 | 15.4 | 15 | 5 | 10 | 2.5 | 47.9 | 64 | quality 15.4 < 24 minimum; generalist (136 intents) |
| praman-compliance-miner | 1 | 0.2605 | - | - | 9.1 | 12.5 | 10 | 0 | 3.8 | 35.4 | 47 | quality 9.1 < 24 minimum |
| txlens | 2 | 0.2584 | - | - | 9 | 12.5 | 10 | 0 | 3.8 | 35.3 | 47 | quality 9.0 < 24 minimum; generalist (136 intents) |
| zk-ship-risk-general | 3 | 0.2581 | - | - | 9 | 12.5 | 5.5 | 0 | 3.8 | 30.8 | 41 | quality 9.0 < 24 minimum |

### SHIP_RATE_ETA_GENERAL

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| a1-preflight | 3 | 0.1671 | 5/5 | 16360 | 14.6 | 15 | 10 | 10 | 3 | 52.6 | 70 | quality 14.6 < 24 minimum; generalist (136 intents) |
| txlens | 1 | 0.1844 | - | - | 6.5 | 12.5 | 10 | 0 | 3.8 | 32.7 | 44 | quality 6.5 < 24 minimum; generalist (136 intents) |
| chainsight-oracle | 2 | 0.1805 | - | - | 6.3 | 12.5 | 10 | 0 | 3.8 | 32.6 | 43 | quality 6.3 < 24 minimum; generalist (128 intents) |

### STORM_ALERT_GENERAL

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| txlens | 2 | 0.1932 | - | - | 6.8 | 12.5 | 10 | 0 | 3.8 | 33 | 44 | quality 6.8 < 24 minimum; generalist (136 intents) |
| a1-preflight | 3 | 0.1697 | - | - | 5.9 | 12.5 | 10 | 0 | 3.8 | 32.2 | 43 | quality 5.9 < 24 minimum; generalist (136 intents) |
| storm-noaa-kp | 1 | 0.2304 | - | - | 8.1 | 12.5 | 5.5 | 0 | 3.8 | 29.8 | 40 | quality 8.1 < 24 minimum |
| storm-gdacs-tc | - | - | 0/5 | 26827 | 0 | 10 | 0 | 0 | 2.5 | 12.5 | 17 | quality 0.0 < 24 minimum; not ranked on this intent: quality from 5 app check(s) only; 0/5 paid answers usable |

Why the app rejected answers: `answer came back raw, not in the intent's shape`, `fields not ok: risk_score=unavailable, risk_level=unavailable`

### WEATHER_CHECK_TEMPERATURE

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| zk-airtemp | - | - | 2/2 | 17638 | 35 | 10 | 0 | 4 | 2.8 | 51.8 | 69 | not ranked on this intent: quality from 2 app check(s) only |

### WEATHER_FORECAST_GENERAL

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| a1-preflight | 2 | 0.1821 | 4/4 | 30520 | 15 | 15 | 10 | 8 | 2.5 | 50.5 | 67 | quality 15.0 < 24 minimum; generalist (136 intents) |
| livecert | 3 | 0.1421 | - | - | 5 | 12.5 | 10 | 0 | 3.8 | 31.2 | 42 | quality 5.0 < 24 minimum; generalist (44 intents) |
| amanat-weather-risk | 1 | 0.2411 | - | - | 8.4 | 12.5 | 6 | 0 | 3.8 | 30.7 | 41 | quality 8.4 < 24 minimum |
| wxf-canada | - | - | 0/1 | 24467 | 0 | 10 | 0 | 0 | 2.5 | 12.5 | 17 | quality 0.0 < 24 minimum; not ranked on this intent: quality from 1 app check(s) only |

Why the app rejected answers: `answer came back raw, not in the intent's shape`

### WEB_SEARCH_GENERAL

| Miner | Rank | Net score | App: usable/paid | Median ms | Q/35 | Rel/15 | Cov/10 | Use/10 | C+L/5 | /75 | /100 | Flags |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| a1-preflight | 2 | 0.1876 | - | - | 6.6 | 12.5 | 10 | 0 | 3.8 | 32.8 | 44 | quality 6.6 < 24 minimum; generalist (136 intents) |
| praman-compliance-miner | 3 | 0.1822 | - | - | 6.4 | 12.5 | 10 | 0 | 3.8 | 32.6 | 44 | quality 6.4 < 24 minimum |
| chainsight-search-node | 1 | 0.2048 | - | - | 7.2 | 12.5 | 5.5 | 0 | 3.8 | 28.9 | 39 | quality 7.2 < 24 minimum |
| sentinel-risk-oracle | 11 | 0.1418 | 0/6 | 23851 | 3.5 | 15 | 5 | 0 | 2.5 | 26 | 35 | quality 3.5 < 24 minimum; 0/6 paid answers usable |
| web-crossref | 7 | 0.1542 | 0/1 | 21690 | 5.4 | 15 | 0.5 | 0 | 2.5 | 23.4 | 31 | quality 5.4 < 24 minimum |

Why the app rejected answers: `answer came back raw, not in the intent's shape`

