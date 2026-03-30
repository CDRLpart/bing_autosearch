(() => {
    if (typeof BING_AUTOSEARCH === "undefined") {
        return;
    }

    window.BING_AUTOSEARCH = BING_AUTOSEARCH;

    const RANDOM_INTERVAL_SENTINEL = 9999;
    const COOKIE_TTL_DAYS = 365;
    const PROVIDERS = {
        gemini: {
            label: "Gemini",
            defaultModel: "gemini-2.5-flash"
        },
        openai: {
            label: "ChatGPT API",
            defaultModel: "gpt-5-mini"
        },
        anthropic: {
            label: "Claude API",
            defaultModel: "claude-sonnet-4-20250514"
        }
    };
    const LOCAL_KEYS = {
        randomMin: "bing_autosearch_random_min",
        randomMax: "bing_autosearch_random_max",
        searchMode: "bing_autosearch_search_mode",
        aiProvider: "bing_autosearch_ai_provider",
        aiModel: "bing_autosearch_ai_model",
        topicBrief: "bing_autosearch_topic_brief",
        smartCookieEnabled: "bing_autosearch_smart_cookie_enabled",
        smartCookieNotes: "bing_autosearch_smart_cookie_notes",
        rememberApiKey: "bing_autosearch_remember_api_key",
        apiKeyPrefix: "bing_autosearch_ai_key_"
    };
    const COOKIE_KEYS = {
        smartProfile: "_smart_cookie_profile",
        smartProfileLabel: "_smart_cookie_profile_label",
        recentTerms: "_smart_cookie_recent_terms"
    };
    const DEFAULTS = {
        randomMin: 10,
        randomMax: 60,
        searchMode: "classic",
        aiProvider: "gemini",
        aiModel: "",
        topicBrief: "",
        smartCookieEnabled: false,
        smartCookieNotes: "",
        rememberApiKey: false
    };

    const baseCookieLoad = BING_AUTOSEARCH.cookies.load.bind(BING_AUTOSEARCH.cookies);
    const baseRandomTerm = BING_AUTOSEARCH.search.engine.terms.random.bind(BING_AUTOSEARCH.search.engine.terms);
    const baseIframeAdd = BING_AUTOSEARCH.search.engine.iframe.add.bind(BING_AUTOSEARCH.search.engine.iframe);

    BING_AUTOSEARCH.advanced = {
        currentProvider: DEFAULTS.aiProvider,
        sessionApiKeys: {
            gemini: "",
            openai: "",
            anthropic: ""
        },
        run: {
            active: false,
            searches: [],
            startedAt: 0,
            timeouts: [],
            timerHandle: null,
            currentIndex: 0,
            totalDuration: 0
        }
    };

    BING_AUTOSEARCH.cookies.set = (name, value, expires = COOKIE_TTL_DAYS) => {
        try {
            let d = new Date();

            d.setTime(d.getTime() + (expires * 24 * 60 * 60 * 1000));
            document.cookie = `${name}=${encodeURIComponent(value ?? "")};expires=${d.toUTCString()};path=/`;
        }
        catch (e) { }
    };

    BING_AUTOSEARCH.cookies.get = (name) => {
        let value = null;

        try {
            let cookies = document.cookie.split(";");

            cookies.forEach((cookie) => {
                let normalized = cookie.trim();

                if (normalized.indexOf(`${name}=`) === 0) {
                    value = decodeURIComponent(normalized.substring(name.length + 1));
                }
            });
        }
        catch (e) { }

        return { name, value };
    };

    BING_AUTOSEARCH.elements.select.searchMode = document.getElementById("slc-search-mode");
    BING_AUTOSEARCH.elements.select.aiProvider = document.getElementById("slc-ai-provider");
    BING_AUTOSEARCH.elements.select.smartCookie = document.getElementById("slc-smart-cookie");
    BING_AUTOSEARCH.elements.input = {
        randomMin: document.getElementById("inp-random-min"),
        randomMax: document.getElementById("inp-random-max"),
        aiKey: document.getElementById("inp-ai-key"),
        aiModel: document.getElementById("inp-ai-model")
    };
    BING_AUTOSEARCH.elements.textarea = {
        topicBrief: document.getElementById("txt-topic-brief"),
        smartCookieNotes: document.getElementById("txt-smart-cookie-notes")
    };
    BING_AUTOSEARCH.elements.checkbox = {
        saveAiKey: document.getElementById("chk-save-ai-key")
    };
    BING_AUTOSEARCH.elements.group = {
        randomRange: document.getElementById("grp-random-range"),
        smartCookieNotes: document.getElementById("grp-smart-cookie-notes")
    };
    BING_AUTOSEARCH.elements.button.clearSmartCookie = document.getElementById("btn-clear-smart-cookie");
    BING_AUTOSEARCH.elements.paragraph = {
        smartCookieProfile: document.getElementById("p-smart-cookie-profile")
    };

    const storage = {
        get: (key, fallback = "") => {
            try {
                let value = window.localStorage.getItem(key);
                return value === null ? fallback : value;
            }
            catch (e) {
                return fallback;
            }
        },
        set: (key, value) => {
            try {
                window.localStorage.setItem(key, value);
            }
            catch (e) { }
        },
        remove: (key) => {
            try {
                window.localStorage.removeItem(key);
            }
            catch (e) { }
        }
    };

    const helpers = {
        clamp: (value, minimum, maximum) => Math.min(Math.max(value, minimum), maximum),
        toInt: (value, fallback) => {
            let parsed = parseInt(value, 10);
            return Number.isNaN(parsed) ? fallback : parsed;
        },
        toBoolean: (value, fallback = false) => {
            if (value === "true" || value === true)
                return true;

            if (value === "false" || value === false)
                return false;

            return fallback;
        },
        providerFor: (providerKey) => PROVIDERS[providerKey] || PROVIDERS[DEFAULTS.aiProvider],
        usesAi: (settings) => settings.searchMode === "ai" || settings.smartCookieEnabled,
        activeModel: (settings) => settings.aiModel || helpers.providerFor(settings.aiProvider).defaultModel,
        trimList: (terms) => {
            let seen = new Set();
            let normalized = [];

            terms.forEach((term) => {
                if (!term)
                    return;

                let cleaned = term.toString().trim().replace(/\s+/g, " ");
                let fingerprint = cleaned.toLowerCase();

                if (!cleaned || seen.has(fingerprint))
                    return;

                seen.add(fingerprint);
                normalized.push(cleaned);
            });

            return normalized;
        },
        readCookieList: (name) => {
            try {
                let value = BING_AUTOSEARCH.cookies.get(name).value;
                return value ? JSON.parse(value) : [];
            }
            catch (e) {
                return [];
            }
        },
        saveCookieList: (name, list) => {
            try {
                BING_AUTOSEARCH.cookies.set(name, JSON.stringify(list), COOKIE_TTL_DAYS);
            }
            catch (e) { }
        },
        extractJson: (text) => {
            if (!text)
                throw new Error("The AI provider returned an empty response.");

            let cleaned = text.trim()
                .replace(/^```json\s*/i, "")
                .replace(/^```\s*/i, "")
                .replace(/\s*```$/i, "")
                .trim();

            try {
                return JSON.parse(cleaned);
            }
            catch (e) {
                let start = cleaned.indexOf("{");
                let end = cleaned.lastIndexOf("}");

                if (start >= 0 && end > start)
                    return JSON.parse(cleaned.substring(start, end + 1));

                throw new Error("The AI response was not valid JSON.");
            }
        },
        readResponseError: async (response) => {
            try {
                let payload = await response.json();

                return payload.error?.message || payload.error?.type || payload.message || `${response.status} ${response.statusText}`;
            }
            catch (e) {
                return `${response.status} ${response.statusText}`;
            }
        },
        providerApiKeyStorageKey: (provider) => `${LOCAL_KEYS.apiKeyPrefix}${provider}`
    };

    const ui = {
        loadSettings: () => {
            let advancedSettings = {
                randomMin: helpers.clamp(helpers.toInt(storage.get(LOCAL_KEYS.randomMin, DEFAULTS.randomMin), DEFAULTS.randomMin), 1, 3600),
                randomMax: helpers.clamp(helpers.toInt(storage.get(LOCAL_KEYS.randomMax, DEFAULTS.randomMax), DEFAULTS.randomMax), 1, 3600),
                searchMode: storage.get(LOCAL_KEYS.searchMode, DEFAULTS.searchMode),
                aiProvider: storage.get(LOCAL_KEYS.aiProvider, DEFAULTS.aiProvider),
                aiModel: storage.get(LOCAL_KEYS.aiModel, DEFAULTS.aiModel),
                topicBrief: storage.get(LOCAL_KEYS.topicBrief, DEFAULTS.topicBrief),
                smartCookieEnabled: helpers.toBoolean(storage.get(LOCAL_KEYS.smartCookieEnabled, DEFAULTS.smartCookieEnabled.toString()), DEFAULTS.smartCookieEnabled),
                smartCookieNotes: storage.get(LOCAL_KEYS.smartCookieNotes, DEFAULTS.smartCookieNotes),
                rememberApiKey: helpers.toBoolean(storage.get(LOCAL_KEYS.rememberApiKey, DEFAULTS.rememberApiKey.toString()), DEFAULTS.rememberApiKey)
            };

            if (advancedSettings.randomMax < advancedSettings.randomMin)
                advancedSettings.randomMax = advancedSettings.randomMin;

            BING_AUTOSEARCH.elements.input.randomMin.value = advancedSettings.randomMin;
            BING_AUTOSEARCH.elements.input.randomMax.value = advancedSettings.randomMax;
            BING_AUTOSEARCH.elements.select.searchMode.value = advancedSettings.searchMode;
            BING_AUTOSEARCH.elements.select.aiProvider.value = advancedSettings.aiProvider;
            BING_AUTOSEARCH.elements.input.aiModel.value = advancedSettings.aiModel;
            BING_AUTOSEARCH.elements.textarea.topicBrief.value = advancedSettings.topicBrief;
            BING_AUTOSEARCH.elements.select.smartCookie.value = advancedSettings.smartCookieEnabled.toString();
            BING_AUTOSEARCH.elements.textarea.smartCookieNotes.value = advancedSettings.smartCookieNotes;
            BING_AUTOSEARCH.elements.checkbox.saveAiKey.checked = advancedSettings.rememberApiKey;

            BING_AUTOSEARCH.advanced.currentProvider = advancedSettings.aiProvider;

            Object.keys(BING_AUTOSEARCH.advanced.sessionApiKeys).forEach((provider) => {
                BING_AUTOSEARCH.advanced.sessionApiKeys[provider] = storage.get(helpers.providerApiKeyStorageKey(provider), "");
            });

            BING_AUTOSEARCH.elements.input.aiKey.value = advancedSettings.rememberApiKey
                ? (BING_AUTOSEARCH.advanced.sessionApiKeys[advancedSettings.aiProvider] || "")
                : "";

            ui.updateModelPlaceholder();
            ui.updateVisibility();
            ui.updateSmartCookieProfile();
            ui.syncRuntimeSettings();
            ui.refreshSettingsSummary();
        },
        readSettingsFromForm: () => {
            let intervalValue = helpers.toInt(BING_AUTOSEARCH.elements.select.interval.value, 10000);
            let randomMin = helpers.clamp(helpers.toInt(BING_AUTOSEARCH.elements.input.randomMin.value, DEFAULTS.randomMin), 1, 3600);
            let randomMax = helpers.clamp(helpers.toInt(BING_AUTOSEARCH.elements.input.randomMax.value, DEFAULTS.randomMax), 1, 3600);

            if (randomMax < randomMin)
                randomMax = randomMin;

            return {
                limit: helpers.clamp(helpers.toInt(BING_AUTOSEARCH.elements.select.limit.value, 35), 1, 100),
                interval: intervalValue,
                randomMin,
                randomMax,
                multitab: BING_AUTOSEARCH.elements.select.multitab.value === "true",
                searchMode: BING_AUTOSEARCH.elements.select.searchMode.value,
                aiProvider: BING_AUTOSEARCH.elements.select.aiProvider.value,
                aiKey: BING_AUTOSEARCH.elements.input.aiKey.value.trim(),
                aiModel: BING_AUTOSEARCH.elements.input.aiModel.value.trim(),
                topicBrief: BING_AUTOSEARCH.elements.textarea.topicBrief.value.trim(),
                smartCookieEnabled: BING_AUTOSEARCH.elements.select.smartCookie.value === "true",
                smartCookieNotes: BING_AUTOSEARCH.elements.textarea.smartCookieNotes.value.trim(),
                rememberApiKey: BING_AUTOSEARCH.elements.checkbox.saveAiKey.checked
            };
        },
        persistSettings: () => {
            let settings = ui.readSettingsFromForm();

            BING_AUTOSEARCH.cookies.set("_multitab_mode", settings.multitab.toString(), COOKIE_TTL_DAYS);
            BING_AUTOSEARCH.cookies.set("_search_interval", settings.interval.toString(), COOKIE_TTL_DAYS);
            BING_AUTOSEARCH.cookies.set("_search_limit", settings.limit.toString(), COOKIE_TTL_DAYS);

            storage.set(LOCAL_KEYS.randomMin, settings.randomMin.toString());
            storage.set(LOCAL_KEYS.randomMax, settings.randomMax.toString());
            storage.set(LOCAL_KEYS.searchMode, settings.searchMode);
            storage.set(LOCAL_KEYS.aiProvider, settings.aiProvider);
            storage.set(LOCAL_KEYS.aiModel, settings.aiModel);
            storage.set(LOCAL_KEYS.topicBrief, settings.topicBrief);
            storage.set(LOCAL_KEYS.smartCookieEnabled, settings.smartCookieEnabled.toString());
            storage.set(LOCAL_KEYS.smartCookieNotes, settings.smartCookieNotes);
            storage.set(LOCAL_KEYS.rememberApiKey, settings.rememberApiKey.toString());

            BING_AUTOSEARCH.advanced.sessionApiKeys[settings.aiProvider] = settings.aiKey;

            if (settings.rememberApiKey)
                storage.set(helpers.providerApiKeyStorageKey(settings.aiProvider), settings.aiKey);
            else
                storage.remove(helpers.providerApiKeyStorageKey(settings.aiProvider));

            ui.syncRuntimeSettings();
            ui.updateVisibility();
            ui.updateSmartCookieProfile();
            ui.refreshSettingsSummary();
        },
        syncRuntimeSettings: () => {
            let settings = ui.readSettingsFromForm();

            BING_AUTOSEARCH.search.limit = settings.limit;
            BING_AUTOSEARCH.search.interval = settings.interval;
            BING_AUTOSEARCH.search.multitab = settings.multitab;
        },
        updateVisibility: () => {
            let isRandom = BING_AUTOSEARCH.elements.select.interval.value === RANDOM_INTERVAL_SENTINEL.toString();
            let smartCookieEnabled = BING_AUTOSEARCH.elements.select.smartCookie.value === "true";

            BING_AUTOSEARCH.elements.group.randomRange.classList.toggle("opacity-50", !isRandom);
            BING_AUTOSEARCH.elements.input.randomMin.disabled = !isRandom;
            BING_AUTOSEARCH.elements.input.randomMax.disabled = !isRandom;
            BING_AUTOSEARCH.elements.group.smartCookieNotes.classList.toggle("d-none", !smartCookieEnabled);
        },
        updateModelPlaceholder: () => {
            let provider = helpers.providerFor(BING_AUTOSEARCH.elements.select.aiProvider.value);
            BING_AUTOSEARCH.elements.input.aiModel.placeholder = `Default: ${provider.defaultModel}`;
        },
        updateSmartCookieProfile: () => {
            let label = BING_AUTOSEARCH.cookies.get(COOKIE_KEYS.smartProfileLabel).value;
            let profile = BING_AUTOSEARCH.cookies.get(COOKIE_KEYS.smartProfile).value;

            if (!profile) {
                BING_AUTOSEARCH.elements.paragraph.smartCookieProfile.innerText = "No smart cookie profile stored yet.";
                return;
            }

            BING_AUTOSEARCH.elements.paragraph.smartCookieProfile.innerText = label ? `${label}: ${profile}` : profile;
        },
        refreshSettingsSummary: () => {
            BING_AUTOSEARCH.elements.div.settings.innerHTML = `<strong>Auto Search Settings:</strong> ${BING_AUTOSEARCH.search.engine.settings.toString()}.`;
        },
        setRuntimeMessage: (message) => {
            BING_AUTOSEARCH.elements.div.timer.innerHTML = `<strong>Auto Search Running:</strong> ${message}`;
        },
        setIdleMessage: (message) => {
            BING_AUTOSEARCH.elements.div.timer.innerHTML = `<strong>Auto Search Timer:</strong> ${message}`;
        },
        toggleRunningState: (isRunning, isPreparing = false) => {
            BING_AUTOSEARCH.elements.button.start.style.display = isRunning ? "none" : "inline-block";
            BING_AUTOSEARCH.elements.button.stop.style.display = isRunning ? "inline-block" : "none";
            BING_AUTOSEARCH.elements.button.start.disabled = isPreparing;
        }
    };

    const ai = {
        buildPrompt: (settings) => {
            let browserLanguage = document.documentElement.lang || navigator.language || "en";
            let smartProfile = BING_AUTOSEARCH.cookies.get(COOKIE_KEYS.smartProfile).value || "";
            let smartLabel = BING_AUTOSEARCH.cookies.get(COOKIE_KEYS.smartProfileLabel).value || "";
            let recentTerms = helpers.readCookieList(COOKIE_KEYS.recentTerms).slice(0, 12);
            let profileInstruction = settings.smartCookieEnabled
                ? "Return a refreshed smart_cookie_profile and a short profile_label."
                : "Set smart_cookie_profile and profile_label to empty strings.";

            return [
                "You create natural Bing search queries for Microsoft Rewards style search automation.",
                "Return only valid JSON with this shape:",
                '{"profile_label":"","smart_cookie_profile":"","terms":["query 1","query 2"]}',
                `Generate exactly ${settings.limit} unique search queries.`,
                "Keep the search terms cohesive, varied, human-like, safe, and easy to search.",
                "Each term should usually be between 2 and 8 words.",
                "No numbering, no markdown, no explanations, no quotes around the whole response.",
                "Avoid repeating recent searches or near-duplicates.",
                `${profileInstruction}`,
                "",
                `language: ${browserLanguage}`,
                `topic_brief: ${settings.topicBrief || "Create a cohesive mix of natural interests."}`,
                `smart_cookie_enabled: ${settings.smartCookieEnabled}`,
                `smart_cookie_notes: ${settings.smartCookieNotes || "None provided."}`,
                `existing_profile_label: ${smartLabel || "None"}`,
                `existing_smart_cookie_profile: ${smartProfile || "None"}`,
                `recent_terms_to_avoid: ${recentTerms.length ? recentTerms.join(" | ") : "None"}`
            ].join("\n");
        },
        requestTerms: async (settings) => {
            let prompt = ai.buildPrompt(settings);
            let provider = settings.aiProvider;

            if (provider === "gemini")
                return await ai.requestGemini(settings, prompt);

            if (provider === "openai")
                return await ai.requestOpenAi(settings, prompt);

            return await ai.requestAnthropic(settings, prompt);
        },
        requestGemini: async (settings, prompt) => {
            let model = helpers.activeModel(settings);
            let response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(settings.aiKey)}`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    contents: [
                        {
                            role: "user",
                            parts: [
                                {
                                    text: prompt
                                }
                            ]
                        }
                    ],
                    generationConfig: {
                        temperature: 0.9,
                        responseMimeType: "application/json"
                    }
                })
            });

            if (!response.ok)
                throw new Error(await helpers.readResponseError(response));

            let payload = await response.json();
            let content = payload.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("\n") || "";

            return helpers.extractJson(content);
        },
        requestOpenAi: async (settings, prompt) => {
            let response = await fetch("https://api.openai.com/v1/chat/completions", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${settings.aiKey}`
                },
                body: JSON.stringify({
                    model: helpers.activeModel(settings),
                    messages: [
                        {
                            role: "developer",
                            content: "Return only valid JSON matching the user's requested shape."
                        },
                        {
                            role: "user",
                            content: prompt
                        }
                    ],
                    response_format: {
                        type: "json_object"
                    },
                    max_completion_tokens: 900
                })
            });

            if (!response.ok)
                throw new Error(await helpers.readResponseError(response));

            let payload = await response.json();
            let content = payload.choices?.[0]?.message?.content || "";

            return helpers.extractJson(content);
        },
        requestAnthropic: async (settings, prompt) => {
            let response = await fetch("https://api.anthropic.com/v1/messages", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "x-api-key": settings.aiKey,
                    "anthropic-version": "2023-06-01"
                },
                body: JSON.stringify({
                    model: helpers.activeModel(settings),
                    max_tokens: 900,
                    system: "Return only valid JSON matching the requested shape.",
                    messages: [
                        {
                            role: "user",
                            content: prompt
                        }
                    ]
                })
            });

            if (!response.ok)
                throw new Error(await helpers.readResponseError(response));

            let payload = await response.json();
            let content = payload.content?.map((part) => part.text || "").join("\n") || "";

            return helpers.extractJson(content);
        },
        normalizePayload: (payload, settings) => {
            let normalizedTerms = helpers.trimList(Array.isArray(payload.terms) ? payload.terms : []);
            let profile = typeof payload.smart_cookie_profile === "string"
                ? payload.smart_cookie_profile.trim().replace(/\s+/g, " ").substring(0, 240)
                : "";
            let profileLabel = typeof payload.profile_label === "string"
                ? payload.profile_label.trim().replace(/\s+/g, " ").substring(0, 50)
                : "";

            if (settings.smartCookieEnabled) {
                if (profile)
                    BING_AUTOSEARCH.cookies.set(COOKIE_KEYS.smartProfile, profile, COOKIE_TTL_DAYS);

                if (profileLabel)
                    BING_AUTOSEARCH.cookies.set(COOKIE_KEYS.smartProfileLabel, profileLabel, COOKIE_TTL_DAYS);
            }

            return {
                terms: normalizedTerms.slice(0, settings.limit),
                profile,
                profileLabel
            };
        }
    };

    BING_AUTOSEARCH.search.engine.window.open = (search) => {
        try {
            let w = window.open(search.url);

            if (w) {
                setTimeout(() => {
                    w.close();
                }, search.closeDelay);
            }
        }
        catch (e) { }
    };

    BING_AUTOSEARCH.search.engine.settings.toString = () => {
        try {
            let settings = ui.readSettingsFromForm();
            let intervalText = settings.interval === RANDOM_INTERVAL_SENTINEL
                ? `Random ${settings.randomMin}-${settings.randomMax} seconds`
                : BING_AUTOSEARCH.elements.select.interval.options[BING_AUTOSEARCH.elements.select.interval.selectedIndex].text;
            let sourceText = helpers.usesAi(settings) ? "AI topics" : "Classic topics";
            let parts = [
                BING_AUTOSEARCH.elements.select.limit.options[BING_AUTOSEARCH.elements.select.limit.selectedIndex].text,
                `${intervalText} interval`,
                `Multi-tab Mode ${settings.multitab ? "Enabled" : "Disabled"}`,
                `Source ${sourceText}`
            ];

            if (helpers.usesAi(settings))
                parts.push(`Provider ${helpers.providerFor(settings.aiProvider).label}`);

            if (settings.smartCookieEnabled)
                parts.push("Smart Cookie enabled");

            return parts.join(", ");
        }
        catch (e) {
            return "Oops! There was an error loading the settings, please clear your browser cookies and reload the page to continue";
        }
    };

    BING_AUTOSEARCH.search.engine.timer.updateEstimatedTime = (search) => {
        if (BING_AUTOSEARCH.advanced.run.active)
            BING_AUTOSEARCH.advanced.run.currentIndex = search.index;
    };

    BING_AUTOSEARCH.search.engine.timer.run = () => {
        let run = BING_AUTOSEARCH.advanced.run;

        if (!run.active)
            return;

        if (run.timerHandle)
            clearTimeout(run.timerHandle);

        const tick = () => {
            if (!run.active)
                return;

            let now = Date.now();
            let elapsed = now - run.startedAt;
            let nextSearch = run.searches.find((search) => search.delay > elapsed);
            let remaining = Math.max((run.startedAt + run.totalDuration) - now, 0);
            let settings = ui.readSettingsFromForm();

            if (remaining <= 0) {
                ui.setRuntimeMessage("Stopping the auto search process...");
                return;
            }

            if (nextSearch) {
                let next = Math.max((run.startedAt + nextSearch.delay) - now, 0);
                let intervalLabel = settings.interval === RANDOM_INTERVAL_SENTINEL
                    ? `Random ${settings.randomMin}-${settings.randomMax}s`
                    : "Fixed";

                ui.setRuntimeMessage(`${intervalLabel} interval active. New auto search in ${BING_AUTOSEARCH.search.engine.timer.toClockFormat(next)}, estimated time to complete ${BING_AUTOSEARCH.search.engine.timer.toClockFormat(remaining, true)}.`);
            }
            else {
                ui.setRuntimeMessage(`Finishing last auto search, estimated time to complete ${BING_AUTOSEARCH.search.engine.timer.toClockFormat(remaining, true)}.`);
            }

            run.timerHandle = setTimeout(tick, 1000);
        };

        tick();
    };

    const runtime = {
        clearRun: () => {
            let run = BING_AUTOSEARCH.advanced.run;

            run.timeouts.forEach((handle) => clearTimeout(handle));

            if (run.timerHandle)
                clearTimeout(run.timerHandle);

            run.active = false;
            run.searches = [];
            run.startedAt = 0;
            run.timeouts = [];
            run.timerHandle = null;
            run.currentIndex = 0;
            run.totalDuration = 0;
        },
        fallbackTerms: (limit, usedTerms = []) => {
            let terms = helpers.trimList(usedTerms);

            while (terms.length < limit) {
                let term = baseRandomTerm();

                if (!terms.some((existing) => existing.toLowerCase() === term.toLowerCase()))
                    terms.push(term);
            }

            return terms;
        },
        buildSearches: (terms, settings) => {
            let searches = [];
            let accumulatedDelay = 0;

            terms.slice(0, settings.limit).forEach((term, index) => {
                let waitAfter = settings.interval;

                if (settings.interval === RANDOM_INTERVAL_SENTINEL)
                    waitAfter = (Math.floor(Math.random() * ((settings.randomMax - settings.randomMin) + 1)) + settings.randomMin) * 1000;

                searches.push({
                    term,
                    index: index + 1,
                    delay: accumulatedDelay,
                    waitAfter,
                    closeDelay: Math.max(2500, Math.min(waitAfter, 10000)),
                    url: `https://www.bing.com/search?q=${encodeURIComponent(term.toLowerCase())}&FORM=${BING_AUTOSEARCH.search.engine.form.random()}`
                });

                accumulatedDelay += waitAfter;
            });

            return searches;
        },
        rememberRecentTerms: (terms) => {
            helpers.saveCookieList(COOKIE_KEYS.recentTerms, helpers.trimList(terms).slice(0, 12));
            ui.updateSmartCookieProfile();
        }
    };

    BING_AUTOSEARCH.search.prepareTerms = async () => {
        let settings = ui.readSettingsFromForm();

        if (!helpers.usesAi(settings))
            return runtime.fallbackTerms(settings.limit);

        if (!settings.aiKey) {
            ui.setIdleMessage("AI mode is enabled but no API key is set. Falling back to classic built-in terms.");
            return runtime.fallbackTerms(settings.limit);
        }

        ui.setRuntimeMessage(`Generating cohesive ${helpers.providerFor(settings.aiProvider).label} topics...`);

        try {
            let payload = await ai.requestTerms(settings);
            let normalized = ai.normalizePayload(payload, settings);
            let terms = normalized.terms;

            if (terms.length < settings.limit)
                terms = runtime.fallbackTerms(settings.limit, terms);

            runtime.rememberRecentTerms(terms);
            ui.updateSmartCookieProfile();

            return terms.slice(0, settings.limit);
        }
        catch (error) {
            ui.setIdleMessage(`AI topic generation failed (${error.message || "unknown error"}). Falling back to classic built-in terms.`);
            return runtime.fallbackTerms(settings.limit);
        }
    };

    BING_AUTOSEARCH.search.start = async () => {
        runtime.clearRun();
        ui.persistSettings();
        ui.toggleRunningState(false, true);

        let settings = ui.readSettingsFromForm();
        let terms = await BING_AUTOSEARCH.search.prepareTerms();
        let searches = runtime.buildSearches(terms, settings);

        if (!searches.length) {
            ui.toggleRunningState(false, false);
            ui.setIdleMessage("Unable to build a search schedule.");
            return;
        }

        let run = BING_AUTOSEARCH.advanced.run;

        run.active = true;
        run.searches = searches;
        run.startedAt = Date.now();
        run.currentIndex = 0;
        run.totalDuration = searches[searches.length - 1].delay + searches[searches.length - 1].closeDelay;

        ui.toggleRunningState(true, false);
        BING_AUTOSEARCH.search.engine.timer.run();

        searches.forEach((search) => {
            let handle = setTimeout(() => {
                if (!BING_AUTOSEARCH.advanced.run.active)
                    return;

                BING_AUTOSEARCH.search.engine.progress.update(search);
                BING_AUTOSEARCH.search.engine.timer.updateEstimatedTime(search);

                if (!settings.multitab)
                    baseIframeAdd(search);
                else
                    BING_AUTOSEARCH.search.engine.window.open(search);

                if (search.index === searches.length) {
                    let stopHandle = setTimeout(() => {
                        BING_AUTOSEARCH.search.stop();
                    }, search.closeDelay);

                    BING_AUTOSEARCH.advanced.run.timeouts.push(stopHandle);
                }
            }, search.delay);

            run.timeouts.push(handle);
        });
    };

    BING_AUTOSEARCH.search.stop = () => {
        runtime.clearRun();
        window.open("https://rewards.bing.com/pointsbreakdown");
        location.reload();
    };

    BING_AUTOSEARCH.load = () => {
        baseCookieLoad();
        ui.loadSettings();
        ui.setIdleMessage("Ready to start.");

        BING_AUTOSEARCH.elements.button.start.addEventListener("click", async () => {
            await BING_AUTOSEARCH.search.start();
        });

        BING_AUTOSEARCH.elements.button.stop.addEventListener("click", () => {
            BING_AUTOSEARCH.search.stop();
        });

        let syncProviderKey = () => {
            let selectedProvider = BING_AUTOSEARCH.elements.select.aiProvider.value;
            let previousProvider = BING_AUTOSEARCH.advanced.currentProvider;

            BING_AUTOSEARCH.advanced.sessionApiKeys[previousProvider] = BING_AUTOSEARCH.elements.input.aiKey.value.trim();
            BING_AUTOSEARCH.advanced.currentProvider = selectedProvider;

            BING_AUTOSEARCH.elements.input.aiKey.value = BING_AUTOSEARCH.advanced.sessionApiKeys[selectedProvider]
                || (BING_AUTOSEARCH.elements.checkbox.saveAiKey.checked ? storage.get(helpers.providerApiKeyStorageKey(selectedProvider), "") : "");

            ui.updateModelPlaceholder();
            ui.persistSettings();
        };

        [
            BING_AUTOSEARCH.elements.select.multitab,
            BING_AUTOSEARCH.elements.select.limit,
            BING_AUTOSEARCH.elements.select.interval,
            BING_AUTOSEARCH.elements.select.searchMode,
            BING_AUTOSEARCH.elements.select.smartCookie
        ].forEach((element) => {
            element.addEventListener("change", () => {
                ui.persistSettings();
            });
        });

        BING_AUTOSEARCH.elements.select.aiProvider.addEventListener("change", () => {
            syncProviderKey();
        });

        [
            BING_AUTOSEARCH.elements.input.randomMin,
            BING_AUTOSEARCH.elements.input.randomMax,
            BING_AUTOSEARCH.elements.input.aiModel,
            BING_AUTOSEARCH.elements.textarea.topicBrief,
            BING_AUTOSEARCH.elements.textarea.smartCookieNotes
        ].forEach((element) => {
            element.addEventListener("input", () => {
                ui.persistSettings();
            });
        });

        BING_AUTOSEARCH.elements.input.aiKey.addEventListener("input", () => {
            BING_AUTOSEARCH.advanced.sessionApiKeys[BING_AUTOSEARCH.elements.select.aiProvider.value] = BING_AUTOSEARCH.elements.input.aiKey.value.trim();
            ui.persistSettings();
        });

        BING_AUTOSEARCH.elements.checkbox.saveAiKey.addEventListener("change", () => {
            ui.persistSettings();
        });

        BING_AUTOSEARCH.elements.button.clearSmartCookie.addEventListener("click", () => {
            BING_AUTOSEARCH.cookies.set(COOKIE_KEYS.smartProfile, "", -1);
            BING_AUTOSEARCH.cookies.set(COOKIE_KEYS.smartProfileLabel, "", -1);
            BING_AUTOSEARCH.cookies.set(COOKIE_KEYS.recentTerms, "", -1);
            ui.updateSmartCookieProfile();
            ui.refreshSettingsSummary();
        });

        ui.refreshSettingsSummary();

        if ("wakeLock" in navigator) {
            BING_AUTOSEARCH.search.wakeLock.activate();

            document.addEventListener("visibilitychange", () => {
                if (document.visibilityState === "visible" && !BING_AUTOSEARCH.search.wakeLock.active)
                    BING_AUTOSEARCH.search.wakeLock.activate();
            });
        }
    };
})();
