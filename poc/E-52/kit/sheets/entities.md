# TC-E52-01 entity review sheet

Generated from the inference report (65 entities). For each entity: agree, rename, merge with another entity, split, or "not an entity" (keep the payloads in `_schemas/`). Record who decided and the time spent in the last columns.

| # | Entity | Kind | Fields | Views (operations) | Decision (agree / rename / merge / split / not an entity) | Notes | Decided by | Minutes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Account | resource | id, name, invertSide, externalId, serverId, reportId | AccountEmbedded (1), AccountEmbedded2 (1), AccountInput (2), AccountCreated (1) |  |  |  |  |
| 2 | Adjustment | resource | name, priceMultiplier, volumeMultiplier, default, id | AdjustmentRead (1), AdjustmentUpdate (1), AdjustmentInput (2), AdjustmentCreated (1) |  |  |  |  |
| 3 | AdjustmentProfile | resource | id, name, priceMultiplier, volumeMultiplier | AdjustmentProfileEmbedded (1), AdjustmentProfileEmbedded2 (1) |  |  |  |  |
| 4 | AdjustmentRule | resource | id, symbolGroup, clientSymbols, warning, serverId, streamId, profileId, index | AdjustmentRuleSummary (1), AdjustmentRuleInput (2), AdjustmentRuleSummary2 (2), AdjustmentRuleSummary3 (2), AdjustmentRuleSummary4 (1) |  |  |  |  |
| 5 | Client | resource | id, name, enabled, type, serverId, streamId, status | ClientSummary (1), ClientUpdate (1), ClientEmbedded (1), ClientEmbedded2 (1) |  |  |  |  |
| 6 | ClientSetting | value | securities, symbols | ClientSettingEmbedded (5), ClientSettingEmbedded2 (5), ClientSettingEmbedded3 (5) |  |  |  |  |
| 7 | CoreSymbol | resource | id, name, symbolGroup, baseAsset, quoteAsset, volumeDigits, priceDigits, pricingTimeout, throttlingInterval, scheduleId, updatedAt | CoreSymbolSummary (1), CoreSymbolSummary2 (1), CoreSymbolCreate (1), CoreSymbolCreated (1), CoreSymbolRead (1), CoreSymbolUpdate (1) |  |  |  |  |
| 8 | Default | resource | id, maxClientMarketDepth, maxBookbMarketDepth | DefaultEmbedded (1) |  |  |  |  |
| 9 | Error | value | key, ref, code | ErrorEmbedded (3), ErrorEmbedded2 (20) |  |  |  |  |
| 10 | ErrorResolution | value | policy, resetSeqNumFlagSupported | ErrorResolutionEmbedded (2), ErrorResolutionEmbedded2 (1) |  |  |  |  |
| 11 | ExternalReportingReport | resource | id, name | ExternalReportingReportSummary (1), ExternalReportingReportUpdate (1) |  |  |  |  |
| 12 | ExternalReportingServer | resource | id, name, type, throttlingInterval, clientSymbolsCount | ExternalReportingServerEmbedded (1), ExternalReportingServerEmbedded2 (1), ExternalReportingServerEmbedded3 (1), ExternalReportingServerSummary (1), ExternalReportingServerCreate (1), ExternalReportingServerCreated (1), ExternalReportingServerRead (1), ExternalReportingServerUpdate (1), ExternalReportingServerEmbedded4 (1), ExternalReportingServerEmbedded5 (1), ExternalReportingServerEmbedded6 (2), ExternalReportingServerEmbedded7 (2), ExternalReportingServerEmbedded8 (8), ExternalReportingServerEmbedded9 (1) |  |  |  |  |
| 13 | ExternalReportingServerParameter | resource | secret, managerId, host, port, id | ExternalReportingServerParameterEmbedded (3), ExternalReportingServerParameterUpdate (1) |  |  |  |  |
| 14 | Interval | value | startTime, startDayOfWeek, endTime, endDayOfWeek, type | IntervalSummary (1), IntervalUpdate (1) |  |  |  |  |
| 15 | Lp | resource | id, name, region, adapter, enabled, pricing, trading | LpEmbedded (1), LpSummary (1), LpRead (1), LpEmbedded2 (1), LpEmbedded3 (1) |  |  |  |  |
| 16 | LpSymbol | value | name, priceMultiplier, volumeMultiplier, bidMarkup, askMarkup, markupType, minVolume, maxVolume, stepVolume, coreSymbolId, coreSymbolName | LpSymbolSummary (1), LpSymbolSummary2 (1), LpSymbolEmbedded (2) |  |  |  |  |
| 17 | LpSymbol2 | resource | name, coreSymbolId, priceMultiplier, volumeMultiplier, bidMarkup, askMarkup, markupType, minVolume, maxVolume, stepVolume, coreSymbolName, id | LpSymbol2Create (1), LpSymbol2Patch (1), LpSymbol2Read (1) |  |  |  |  |
| 18 | Markup | resource | id, name | MarkupInput (2), MarkupCreated (1), MarkupRead (1) |  |  |  |  |
| 19 | MarkupProfile | resource | id, name | MarkupProfileEmbedded (4), MarkupProfileSummary (1) |  |  |  |  |
| 20 | MarkupSymbol | value | name, bidMarkup, askMarkup, type, spreadProfileId | MarkupSymbolRead (1), MarkupSymbolUpdate (1) |  |  |  |  |
| 21 | Node | resource | id, name, clientSymbolsCount, serversCount, streamsCount, nodeId | NodeEmbedded (4), NodeSummary (1), NodeCreate (1), NodeCreated (1), NodeRead (1), NodeUpdate (1), NodeEmbedded2 (1) |  |  |  |  |
| 22 | NodeServer | value | name, type, riskReportingEnabled, throttlingInterval, serverId, secret | NodeServerCreate (1), NodeServerCreated (1) |  |  |  |  |
| 23 | NodeStream | resource | id, name, clientSymbolsCount, markupProfileId, streamId | NodeStreamEmbedded (1), NodeStreamSummary (1), NodeStreamSummary2 (1), NodeStreamCreate (1), NodeStreamCreated (1) |  |  |  |  |
| 24 | NodeSymbol | value | name, coreSymbolId, streamId | NodeSymbolSummary (1), NodeSymbolSummary2 (1), NodeSymbolCreate (1), NodeSymbolRead (1), NodeSymbolUpdate (1) |  |  |  |  |
| 25 | NodeSymbolMarkup | value | bidMarkup, askMarkup, type | NodeSymbolMarkupEmbedded (2), NodeSymbolMarkupEmbedded2 (1) |  |  |  |  |
| 26 | OrderLifetime | resource | name, marketFokTimeout, marketIocTimeout, limitFokTimeout, limitIocTimeout, default, id | OrderLifetimeRead (1), OrderLifetimeUpdate (1), OrderLifetimeInput (2), OrderLifetimeCreated (1) |  |  |  |  |
| 27 | OrderLifetimeProfile | resource | id, name, marketFokTimeout, marketIocTimeout, limitFokTimeout, limitIocTimeout | OrderLifetimeProfileEmbedded (1) |  |  |  |  |
| 28 | OrderLifetimeRule | resource | id, symbolGroup, warning, serverId, streamId, profileId, index | OrderLifetimeRuleSummary (1), OrderLifetimeRuleInput (2), OrderLifetimeRuleSummary2 (1), OrderLifetimeRuleSummary3 (1), OrderLifetimeRuleSummary4 (1), OrderLifetimeRuleSummary5 (1), OrderLifetimeRuleSummary6 (1) |  |  |  |  |
| 29 | PriceFiltering | resource | maxClientMarketDepth, maxBookbMarketDepth, name, id | PriceFilteringRead (1), PriceFilteringUpdate (1), PriceFilteringCreate (1), PriceFilteringCreated (1), PriceFilteringUpdate2 (1) |  |  |  |  |
| 30 | PriceFilteringProfile | resource | id, name, maxClientMarketDepth, maxBookbMarketDepth | PriceFilteringProfileEmbedded (1) |  |  |  |  |
| 31 | PriceFilteringRule | resource | id, symbolGroup, clientSymbols, warning, serverId, streamId, profileId, index | PriceFilteringRuleSummary (1), PriceFilteringRuleInput (2), PriceFilteringRuleSummary2 (2), PriceFilteringRuleSummary3 (2), PriceFilteringRuleSummary4 (1) |  |  |  |  |
| 32 | Pricing | resource | name, mode, aggregationMethod, lps, id | PricingCreate (1), PricingCreated (1), PricingUpdate (1) |  |  |  |  |
| 33 | PricingClient | resource | id, enabled | PricingClientEmbedded (2) |  |  |  |  |
| 34 | PricingInterval | value | start, end, dayOfWeek | PricingIntervalEmbedded (6) |  |  |  |  |
| 35 | PricingProfile | resource | id, name, mode, aggregationMethod | PricingProfileSummary (1), PricingProfileEmbedded (1) |  |  |  |  |
| 36 | PricingRule | resource | id, symbolGroup, clientSymbols, warning, serverId, streamId, profileId, index | PricingRuleSummary (1), PricingRuleInput (2), PricingRuleSummary2 (2), PricingRuleSummary3 (2), PricingRuleSummary4 (1) |  |  |  |  |
| 37 | ProfileSetting | value | settings | ProfileSettingModel (2) |  |  |  |  |
| 38 | ProfileSpread | resource | id, name, applyMaxToLower | ProfileSpreadEmbedded (1), ProfileSpreadCreate (1), ProfileSpreadCreated (1), ProfileSpreadRead (1), ProfileSpreadUpdate (1), ProfileSpreadEmbedded2 (1) |  |  |  |  |
| 39 | ReportRule | value | book, side, symbolGroup, clientSymbols, accounts, accountRegexp, accountGroups, accountGroupRegexp, result, comment, lpId, serverId, accountId, index, warning | ReportRuleSummary (1), ReportRuleInput (2), ReportRuleSummary2 (1), ReportRuleSummary3 (1), ReportRuleSummary4 (1), ReportRuleSummary5 (1) |  |  |  |  |
| 40 | Routing | resource | name, executionType, minBBookDelay, maxBBookDelay, default, id | RoutingRead (1), RoutingUpdate (1), RoutingCreate (1), RoutingCreated (1), RoutingUpdate2 (1) |  |  |  |  |
| 41 | RoutingProfile | resource | id, name, executionType, minBBookDelay, maxBBookDelay | RoutingProfileEmbedded (1) |  |  |  |  |
| 42 | RoutingRule | value | symbolGroup, clientSymbols, accounts, accountRegexp, accountGroups, accountGroupRegexp, country, color, side, minVolume, maxVolume, comment, warning, serverId, streamId, profileId, index | RoutingRuleSummary (2), RoutingRuleInput (2), RoutingRuleSummary2 (2), RoutingRuleSummary3 (2) |  |  |  |  |
| 43 | RuleCoreSymbol | resource | id, name | RuleCoreSymbolEmbedded (10), RuleCoreSymbolEmbedded2 (1) |  |  |  |  |
| 44 | Schedule | resource | id, name, timezone, city, coreSymbolCount | ScheduleEmbedded (1), ScheduleEmbedded2 (1), ScheduleEmbedded3 (1), ScheduleEmbedded4 (1), ScheduleEmbedded5 (1), ScheduleEmbedded6 (2), ScheduleEmbedded7 (2), ScheduleSummary (1), ScheduleCreate (1), ScheduleCreated (1), ScheduleRead (1), ScheduleUpdate (1) |  |  |  |  |
| 45 | Server | resource | id, name, type, throttlingInterval, clientSymbolsCount, streamsCount, autosync, connectionStatus, clientsConnectionStatus, pricingConnectionStatus, tradingConnections, autoSyncDisabled, settings, defaultSettings, tradingClients, pricingClient, riskReportingEnabled | ServerSummary (1), ServerRead (1), ServerUpdate (1) |  |  |  |  |
| 46 | ServerClient | value | enabled, streamId, clientId | ServerClientCreate (1), ServerClientCreated (1) |  |  |  |  |
| 47 | ServerParameter | value | plant, environment, managerLogin, managerPassword | ServerParameterEmbedded (3), ServerParameterUpdate (1) |  |  |  |  |
| 48 | ServerReport | resource | id, name, accountsCount | ServerReportEmbedded (1), ServerReportEmbedded2 (1), ServerReportCreate (1), ServerReportCreated (1) |  |  |  |  |
| 49 | ServerStream | resource | id, name, clientSymbolsCount, tradingEnabled, pricingEnabled, streamId | ServerStreamEmbedded (1), ServerStreamCreate (1), ServerStreamUpdate (1) |  |  |  |  |
| 50 | ServerSymbol | value | name, routingRules, lpMarkups, isTradable, executionType, pricingMode, lpVolumeValidation, lpMultipliers | ServerSymbolSummary (1), ServerSymbolSummary2 (1), ServerSymbolSummary3 (1), ServerSymbolSummary4 (1), ServerSymbolSummary5 (1), ServerSymbolRead (1) |  |  |  |  |
| 51 | SpreadProfile | resource | id, name, tobMinSpread, tobMaxSpread, applyMaxToLower | SpreadProfileEmbedded (1), SpreadProfileSummary (1) |  |  |  |  |
| 52 | Stream | resource | id, name, clientSymbol, markupProfileId | StreamEmbedded (1), StreamEmbedded2 (1), StreamEmbedded3 (6), StreamEmbedded4 (10), StreamRead (1), StreamUpdate (1) |  |  |  |  |
| 53 | SymbolCoreSymbol | resource | id, name, symbolGroup, baseAsset, quoteAsset, volumeDigits, priceDigits, pricingTimeout, throttlingInterval | SymbolCoreSymbolEmbedded (1), SymbolCoreSymbolEmbedded2 (3) |  |  |  |  |
| 54 | SymbolLp | resource | id, name, pricingPriority | SymbolLpEmbedded (1), SymbolLpEmbedded2 (1) |  |  |  |  |
| 55 | SymbolMarkup | resource | id, name, bidMarkup, askMarkup, type, spreadProfileName, tobMinSpread, tobMaxSpread | SymbolMarkupSummary (1) |  |  |  |  |
| 56 | SymbolOrderLifetimeProfile | resource | id, name, marketFokTimeout, marketIocTimeout, limitFokTimeout, limitIocTimeout | SymbolOrderLifetimeProfileEmbedded (1) |  |  |  |  |
| 57 | SymbolPriceFilteringProfile | resource | id, name, maxClientMarketDepth, maxBookbMarketDepth | SymbolPriceFilteringProfileEmbedded (1), SymbolPriceFilteringProfileEmbedded2 (1) |  |  |  |  |
| 58 | SymbolProfile | resource | id, name, priceMultiplier, volumeMultiplier | SymbolProfileEmbedded (2), SymbolProfileEmbedded2 (2), SymbolProfileEmbedded3 (1), SymbolProfileEmbedded4 (10) |  |  |  |  |
| 59 | SymbolSpread | value | marketDepthLayer, min, max | SymbolSpreadEmbedded (1), SymbolSpreadEmbedded2 (2), SymbolSpreadCreate (1), SymbolSpreadEmbedded3 (1), SymbolSpreadUpdate (1) |  |  |  |  |
| 60 | SymbolStream | resource | id, name, nodeId | SymbolStreamEmbedded (1) |  |  |  |  |
| 61 | TradingClient | resource | id, enabled | TradingClientEmbedded (3) |  |  |  |  |
| 62 | TradingInterval | value | start, end, dayOfWeek | TradingIntervalEmbedded (6) |  |  |  |  |
| 63 | Useless | value | key, noMapping | UselessEmbedded (3), UselessEmbedded2 (20) |  |  |  |  |
| 64 | User | value | userId, username, roles, email, firstName, lastName, password | UserSummary (1), UserCreate (1), UserCreated (1) |  |  |  |  |
| 65 | Warning | value | unused | WarningEmbedded (1), WarningEmbedded2 (2), WarningEmbedded3 (9), WarningEmbedded4 (10), WarningEmbedded5 (1) |  |  |  |  |
