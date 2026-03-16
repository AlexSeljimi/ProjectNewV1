const input = document.getElementById("chatInput");
const sendButton = document.getElementById("sendChat");
const chatContainer = document.getElementById("chat-container");

const CHAT_RESULTS_THRESHOLD = 12;

const GENRE_ALIASES = [
    { phrase: "science fiction", genre: "Sci-Fi" },
    { phrase: "sci fi", genre: "Sci-Fi" },
    { phrase: "scifi", genre: "Sci-Fi" },
    { phrase: "funny", genre: "Comedy" },
    { phrase: "comedic", genre: "Comedy" },
    { phrase: "hilarious", genre: "Comedy" },
    { phrase: "romantic", genre: "Romance" },
    { phrase: "love story", genre: "Romance" },
    { phrase: "scary", genre: "Horror" },
    { phrase: "creepy", genre: "Horror" },
    { phrase: "spooky", genre: "Horror" },
    { phrase: "detective", genre: "Mystery" },
    { phrase: "whodunit", genre: "Mystery" },
    { phrase: "historical", genre: "History" },
    { phrase: "film noir", genre: "Film-Noir" }
].map((entry) => ({
    phrase: normalizeText(entry.phrase),
    genre: entry.genre
})).sort((left, right) => right.phrase.length - left.phrase.length);

const RESET_PATTERNS = [
    /^\s*reset\s*$/i,
    /^\s*start over\s*$/i,
    /^\s*new search\s*$/i,
    /^\s*something else\s*$/i,
    /^\s*another one\s*$/i
];

const SKIP_PATTERNS = [
    /\bno preference\b/,
    /\bdoesn t matter\b/,
    /\bdoes not matter\b/,
    /\bnot important\b/,
    /\bwhatever\b/,
    /\banything is fine\b/,
    /\beither is fine\b/,
    /\bsurprise me\b/,
    /\bignore it\b/,
    /\bignore that\b/,
    /\bignore\b/,
    /^\s*no\s*$/i
];

const NEGATION_PREFIXES = [
    "but not",
    "without",
    "except",
    "not",
    "no"
];

let allGenres = [];
let allActors = [];
let genreMatchers = [];
let actorMatchers = [];
let typingBubble = null;

const chatDataPromise = loadChatData();

let chatState = createInitialChatState();

sendButton.addEventListener("click", sendPrompt);
input.addEventListener("keydown", (event) => {
    if(event.key === "Enter") sendPrompt();
});

async function loadChatData() {
    try {
        const response = await fetch(`${API_BASE}/chat-data`);

        if(!response.ok) {
            throw new Error("Could not load chat data");
        }

        const data = await response.json();

        allGenres = Array.isArray(data.genres) ? data.genres : [];
        allActors = Array.isArray(data.actors) ? data.actors : [];

        genreMatchers = buildMatchers(allGenres);
        actorMatchers = buildMatchers(allActors);
    } catch (error) {
        console.error("Failed to load chat data", error);
        allGenres = [];
        allActors = [];
        genreMatchers = [];
        actorMatchers = [];
    }
}

function createEmptyPreferences() {
    return {
        genre: null,
        requiredGenres: [],
        excludedGenres: [],
        actor: null,
        excludedActors: [],
        rating: null,
        runtimeMinMinutes: null,
        runtimeMaxMinutes: null,
        bechdelMin: null,
        yearMin: null,
        yearMax: null
    };
}

function createSkippedSlots() {
    return {
        genre: false,
        actor: false,
        rating: false,
        runtime: false,
        bechdel: false,
        year: false
    };
}

function createInitialChatState() {
    return {
        preferences: createEmptyPreferences(),
        skippedSlots: createSkippedSlots(),
        pendingSlot: null,
        pendingSlotMode: null,
        lastUpdatedSlot: null
    };
}

function resetConversation() {
    chatState = createInitialChatState();
}

function normalizeText(value) {
    return value
        .toLowerCase()
        .replace(/&/g, " and ")
        .replace(/[^a-z0-9]+/g, " ")
        .trim()
        .replace(/\s+/g, " ");
}

function padNormalizedText(value) {
    const normalized = normalizeText(value);
    return normalized ? ` ${normalized} ` : " ";
}

function buildMatchers(values) {
    return values
        .filter((value) => typeof value === "string" && value.trim())
        .map((value) => ({
            value,
            normalized: normalizeText(value)
        }))
        .filter((entry) => entry.normalized)
        .sort((left, right) => right.normalized.length - left.normalized.length);
}

function containsPhrase(normalizedMessage, phrase) {
    return normalizedMessage.includes(` ${phrase} `);
}

function uniqueValues(values) {
    return [...new Set(values.filter((value) => typeof value === "string" && value.trim()))];
}

function arraysEqual(left, right) {
    if(left.length !== right.length) {
        return false;
    }

    return left.every((value, index) => value === right[index]);
}

function addUniqueValues(values, additions) {
    return uniqueValues([...values, ...additions]);
}

function removeValue(values, valueToRemove) {
    return values.filter((value) => value !== valueToRemove);
}

function replaceWithSpaces(value, start, length) {
    return value.slice(0, start) + " ".repeat(length) + value.slice(start + length);
}

function collectNegatedMatches(normalizedMessage, matchers) {
    const matchedValues = [];
    let sanitizedMessage = normalizedMessage;

    for(const matcher of matchers) {
        for(const prefix of NEGATION_PREFIXES) {
            const pattern = ` ${prefix} ${matcher.normalized} `;
            let index = sanitizedMessage.indexOf(pattern);

            while(index !== -1) {
                matchedValues.push(matcher.value);
                sanitizedMessage = replaceWithSpaces(sanitizedMessage, index, pattern.length);
                index = sanitizedMessage.indexOf(pattern);
            }
        }
    }

    return {
        values: uniqueValues(matchedValues),
        sanitizedMessage
    };
}

function getRequiredGenres(preferences) {
    if(Array.isArray(preferences.requiredGenres) && preferences.requiredGenres.length > 0) {
        return uniqueValues(preferences.requiredGenres);
    }

    if(typeof preferences.genre === "string" && preferences.genre.trim()) {
        return [preferences.genre.trim()];
    }

    return [];
}

function setRequiredGenres(preferences, genres) {
    const normalizedGenres = uniqueValues(genres);
    preferences.requiredGenres = normalizedGenres;
    preferences.genre = normalizedGenres[0] ?? null;
}

function clampNumber(value, min, max) {
    if(!Number.isFinite(value)) return null;
    return Math.max(min, Math.min(max, value));
}

function parseDurationToMinutes(amount, unit) {
    const value = Number(amount);

    if(!Number.isFinite(value)) {
        return null;
    }

    if(unit.startsWith("h")) {
        return Math.round(value * 60);
    }

    return Math.round(value);
}

function hasRuntimePreference(preferences) {
    return preferences.runtimeMinMinutes !== null || preferences.runtimeMaxMinutes !== null;
}

function hasYearPreference(preferences) {
    return preferences.yearMin !== null || preferences.yearMax !== null;
}

function hasAnyCriteria(preferences) {
    return Boolean(
        getRequiredGenres(preferences).length > 0 ||
        preferences.excludedGenres.length > 0 ||
        preferences.actor ||
        preferences.excludedActors.length > 0 ||
        preferences.rating !== null ||
        preferences.bechdelMin !== null ||
        hasRuntimePreference(preferences) ||
        hasYearPreference(preferences)
    );
}

function parseYearValue(value) {
    const year = Number(value);

    if(!Number.isInteger(year) || year < 1800 || year > 2100) {
        return null;
    }

    return year;
}

function buildYearRange(yearMin, yearMax = yearMin) {
    const normalizedMin = parseYearValue(yearMin);
    const normalizedMax = parseYearValue(yearMax);

    if(normalizedMin === null || normalizedMax === null) {
        return null;
    }

    if(normalizedMin <= normalizedMax) {
        return {
            yearMin: normalizedMin,
            yearMax: normalizedMax
        };
    }

    return {
        yearMin: normalizedMax,
        yearMax: normalizedMin
    };
}

function parseTwoDigitDecade(decadeDigits) {
    const decade = Number(decadeDigits);

    if(!Number.isInteger(decade) || decade < 0 || decade > 99) {
        return null;
    }

    return decade <= 20 ? 2000 + decade : 1900 + decade;
}

function extractGenres(normalizedMessage) {
    const matchedGenres = [];

    for(const alias of GENRE_ALIASES) {
        if(containsPhrase(normalizedMessage, alias.phrase)) {
            matchedGenres.push(alias.genre);
        }
    }

    for(const genre of genreMatchers) {
        if(containsPhrase(normalizedMessage, genre.normalized)) {
            matchedGenres.push(genre.value);
        }
    }

    return uniqueValues(matchedGenres);
}

function extractGenre(normalizedMessage) {
    return extractGenres(normalizedMessage)[0] ?? null;
}

function extractActor(normalizedMessage) {
    for(const actor of actorMatchers) {
        if(containsPhrase(normalizedMessage, actor.normalized)) {
            return actor.value;
        }
    }

    return null;
}

function extractRating(message) {
    const explicitPatterns = [
        /(?:rating|rated|imdb)\s*(?:of\s*)?(?:above|over|at least|minimum|min|>=)?\s*(\d(?:\.\d+)?)/i,
        /(?:above|over|at least|minimum|min|>=)\s*(\d(?:\.\d+)?)\s*(?:rating|on imdb)?/i,
        /(\d(?:\.\d+)?)\s*(?:or higher|\+)\b/i
    ];

    for(const pattern of explicitPatterns) {
        const match = message.match(pattern);

        if(match) {
            return clampNumber(Number(match[1]), 0, 10);
        }
    }

    if(/\b(really high imdb rating|very high imdb rating|very high rating|really high rating|top rated|excellent rating|masterpiece|very highly rated)\b/i.test(message)) {
        return 8;
    }

    if(/\b(high imdb rating|high rating|high-rated|highly rated|great rating|really good rating|well rated)\b/i.test(message)) {
        return 7.5;
    }

    if(/\bgood rating\b/i.test(message)) {
        return 7;
    }

    return null;
}

function extractRuntime(message) {
    const lowered = message.toLowerCase();
    const betweenMatch = lowered.match(/between\s+(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?)\s+and\s+(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?)/i);

    if(betweenMatch) {
        return {
            runtimeMinMinutes: parseDurationToMinutes(betweenMatch[1], betweenMatch[2]),
            runtimeMaxMinutes: parseDurationToMinutes(betweenMatch[3], betweenMatch[4])
        };
    }

    const maxPatterns = [
        /(under|less than|at most|max(?:imum)?|no more than)\s+(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?)/i,
        /(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?)\s*(?:or less|max)\b/i
    ];

    for(const pattern of maxPatterns) {
        const match = lowered.match(pattern);

        if(match) {
            const amount = match[2] ?? match[1];
            const unit = match[3] ?? match[2];

            return {
                runtimeMinMinutes: null,
                runtimeMaxMinutes: parseDurationToMinutes(amount, unit)
            };
        }
    }

    const minPatterns = [
        /(over|above|at least|minimum|min|longer than|more than)\s+(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?)/i,
        /(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?)\s*(?:or more|min)\b/i
    ];

    for(const pattern of minPatterns) {
        const match = lowered.match(pattern);

        if(match) {
            const amount = match[2] ?? match[1];
            const unit = match[3] ?? match[2];

            return {
                runtimeMinMinutes: parseDurationToMinutes(amount, unit),
                runtimeMaxMinutes: null
            };
        }
    }

    if(/\b(under 2 hours|less than 2 hours|short|quick)\b/i.test(lowered) || /\bunder two hours\b/i.test(lowered)) {
        return {
            runtimeMinMinutes: null,
            runtimeMaxMinutes: 120
        };
    }

    if(/\b(over 2 hours|more than 2 hours|at least 2 hours|long|epic)\b/i.test(lowered) || /\b(over two hours|at least two hours|more than two hours)\b/i.test(lowered)) {
        return {
            runtimeMinMinutes: 120,
            runtimeMaxMinutes: null
        };
    }

    return null;
}

function extractYear(message) {
    const lowered = message.toLowerCase();

    const aroundMatch = lowered.match(/\b(?:around|about)\s+((?:18|19|20)\d{2})\b/i);

    if(aroundMatch) {
        const year = parseYearValue(aroundMatch[1]);

        if(year !== null) {
            return buildYearRange(year - 2, year + 2);
        }
    }

    const betweenMatch = lowered.match(/\bbetween\s+((?:18|19|20)\d{2})\s+(?:and|to)\s+((?:18|19|20)\d{2})\b/i);

    if(betweenMatch) {
        return buildYearRange(betweenMatch[1], betweenMatch[2]);
    }

    const fromToMatch = lowered.match(/\bfrom\s+((?:18|19|20)\d{2})\s+(?:to|through|until|-)\s+((?:18|19|20)\d{2})\b/i);

    if(fromToMatch) {
        return buildYearRange(fromToMatch[1], fromToMatch[2]);
    }

    const fourDigitDecadeMatch = lowered.match(/\b(?:from|in|made in|released in|set in)?\s*(?:the\s+)?((?:18|19|20)\d0)s\b/i);

    if(fourDigitDecadeMatch) {
        const decadeStart = parseYearValue(fourDigitDecadeMatch[1]);

        if(decadeStart !== null) {
            return buildYearRange(decadeStart, decadeStart + 9);
        }
    }

    const twoDigitDecadeMatch = lowered.match(/\b(?:from|in|made in|released in|set in)?\s*(?:the\s+)?(\d{2})s\b/i);

    if(twoDigitDecadeMatch) {
        const decadeStart = parseTwoDigitDecade(twoDigitDecadeMatch[1]);

        if(decadeStart !== null) {
            return buildYearRange(decadeStart, decadeStart + 9);
        }
    }

    const exactYearMatch = lowered.match(/\b((?:18|19|20)\d{2})\b/i);

    if(exactYearMatch) {
        return buildYearRange(exactYearMatch[1]);
    }

    return null;
}

function extractBechdel(message, normalizedMessage) {
    const numericMatch = message.match(/bechdel(?: test| score)?\s*(?:of\s*|score\s*|at least\s*|minimum\s*|min\s*|above\s*|over\s*|>=\s*)?([0-3])/i);

    if(numericMatch) {
        return {
            bechdelMin: clampNumber(Number(numericMatch[1]), 0, 3),
            skipped: false
        };
    }

    if(/\b(pass|passes|passing)\b/i.test(message) && /\bbechdel\b/i.test(message)) {
        return {
            bechdelMin: 2,
            skipped: false
        };
    }

    if(containsPhrase(normalizedMessage, "strong bechdel") || containsPhrase(normalizedMessage, "high bechdel")) {
        return {
            bechdelMin: 3,
            skipped: false
        };
    }

    if(/\bbechdel\b/i.test(message) && SKIP_PATTERNS.some((pattern) => pattern.test(normalizedMessage))) {
        return {
            bechdelMin: null,
            skipped: true
        };
    }

    if(chatState.pendingSlot === "bechdel") {
        if(/\byes\b/i.test(message)) {
            return {
                bechdelMin: 2,
                skipped: false
            };
        }

        if(SKIP_PATTERNS.some((pattern) => pattern.test(normalizedMessage))) {
            return {
                bechdelMin: null,
                skipped: true
            };
        }
    }

    return null;
}

function applyUserMessage(message) {
    const normalizedMessage = padNormalizedText(message);
    const changedSlots = [];
    const recognizedSlots = new Set();
    const preferences = chatState.preferences;
    const genreNegationResult = collectNegatedMatches(normalizedMessage, genreMatchers);
    const actorNegationResult = collectNegatedMatches(genreNegationResult.sanitizedMessage, actorMatchers);
    const positiveMessage = actorNegationResult.sanitizedMessage;

    const currentRequiredGenres = getRequiredGenres(preferences);
    const excludedGenres = genreNegationResult.values;
    const excludedActors = actorNegationResult.values;
    const extractedGenres = extractGenres(positiveMessage);
    const extractedActor = extractActor(positiveMessage);

    if(excludedGenres.length > 0) {
        recognizedSlots.add("genre");
    }

    if(excludedActors.length > 0) {
        recognizedSlots.add("actor");
    }

    if(extractedGenres.length > 0) {
        recognizedSlots.add("genre");
    }

    if(extractedActor) {
        recognizedSlots.add("actor");
    }

    const conflictingPositiveGenres = extractedGenres.filter((genre) => excludedGenres.includes(genre));

    const genreConflict = conflictingPositiveGenres.length > 0
        ? {
            slot: "genre",
            value: conflictingPositiveGenres[0]
        }
        : null;

    const actorConflict = extractedActor && excludedActors.includes(extractedActor)
        ? {
            slot: "actor",
            value: extractedActor
        }
        : null;

    const conflict = genreConflict || actorConflict;
    const shouldReplaceGenres = chatState.pendingSlot === "genre" && chatState.pendingSlotMode === "relax";

    if(excludedGenres.length > 0 && !genreConflict) {
        const mergedExcludedGenres = addUniqueValues(preferences.excludedGenres, excludedGenres);
        const updatedRequiredGenres = currentRequiredGenres.filter((genre) => !mergedExcludedGenres.includes(genre));

        if(!arraysEqual(currentRequiredGenres, updatedRequiredGenres)) {
            setRequiredGenres(preferences, updatedRequiredGenres);
            chatState.skippedSlots.genre = false;

            if(!changedSlots.includes("genre")) {
                changedSlots.push("genre");
            }
        }

        if(!arraysEqual(preferences.excludedGenres, mergedExcludedGenres)) {
            preferences.excludedGenres = mergedExcludedGenres;
            chatState.skippedSlots.genre = false;
            chatState.lastUpdatedSlot = "genre";

            if(!changedSlots.includes("genre")) {
                changedSlots.push("genre");
            }
        }
    }

    if(extractedGenres.length > 0 && !genreConflict) {
        const updatedExcludedGenres = preferences.excludedGenres.filter((genre) => !extractedGenres.includes(genre));
        const nextRequiredGenres = shouldReplaceGenres
            ? uniqueValues(extractedGenres)
            : addUniqueValues(getRequiredGenres(preferences), extractedGenres);

        if(!arraysEqual(preferences.excludedGenres, updatedExcludedGenres)) {
            preferences.excludedGenres = updatedExcludedGenres;

            if(!changedSlots.includes("genre")) {
                changedSlots.push("genre");
            }
        }

        if(!arraysEqual(getRequiredGenres(preferences), nextRequiredGenres)) {
            setRequiredGenres(preferences, nextRequiredGenres);
            chatState.skippedSlots.genre = false;
            chatState.lastUpdatedSlot = "genre";

            if(!changedSlots.includes("genre")) {
                changedSlots.push("genre");
            }
        }
    }

    if(excludedActors.length > 0 && !actorConflict) {
        const mergedExcludedActors = addUniqueValues(preferences.excludedActors, excludedActors);

        if(preferences.actor && mergedExcludedActors.includes(preferences.actor)) {
            preferences.actor = null;
            chatState.skippedSlots.actor = false;
            changedSlots.push("actor");
        }

        if(!arraysEqual(preferences.excludedActors, mergedExcludedActors)) {
            preferences.excludedActors = mergedExcludedActors;
            chatState.skippedSlots.actor = false;
            chatState.lastUpdatedSlot = "actor";

            if(!changedSlots.includes("actor")) {
                changedSlots.push("actor");
            }
        }
    }

    if(extractedActor && !actorConflict) {
        const updatedExcludedActors = removeValue(preferences.excludedActors, extractedActor);

        if(!arraysEqual(preferences.excludedActors, updatedExcludedActors)) {
            preferences.excludedActors = updatedExcludedActors;
            changedSlots.push("actor");
        }

        if(preferences.actor !== extractedActor) {
            preferences.actor = extractedActor;
            chatState.skippedSlots.actor = false;
            chatState.lastUpdatedSlot = "actor";

            if(!changedSlots.includes("actor")) {
                changedSlots.push("actor");
            }
        }
    }

    const extractedRating = extractRating(message);

    if(extractedRating !== null && preferences.rating !== extractedRating) {
        preferences.rating = extractedRating;
        chatState.skippedSlots.rating = false;
        chatState.lastUpdatedSlot = "rating";
        changedSlots.push("rating");
        recognizedSlots.add("rating");
    } else if(extractedRating !== null) {
        recognizedSlots.add("rating");
    }

    const extractedRuntime = extractRuntime(message);

    if(extractedRuntime) {
        const runtimeChanged =
            preferences.runtimeMinMinutes !== extractedRuntime.runtimeMinMinutes ||
            preferences.runtimeMaxMinutes !== extractedRuntime.runtimeMaxMinutes;

        preferences.runtimeMinMinutes = extractedRuntime.runtimeMinMinutes;
        preferences.runtimeMaxMinutes = extractedRuntime.runtimeMaxMinutes;
        chatState.skippedSlots.runtime = false;

        if(runtimeChanged) {
            chatState.lastUpdatedSlot = "runtime";
            changedSlots.push("runtime");
        }

        recognizedSlots.add("runtime");
    }

    const extractedYear = extractYear(message);

    if(extractedYear) {
        const yearChanged =
            preferences.yearMin !== extractedYear.yearMin ||
            preferences.yearMax !== extractedYear.yearMax;

        preferences.yearMin = extractedYear.yearMin;
        preferences.yearMax = extractedYear.yearMax;
        chatState.skippedSlots.year = false;

        if(yearChanged) {
            chatState.lastUpdatedSlot = "year";
            changedSlots.push("year");
        }

        recognizedSlots.add("year");
    }

    const extractedBechdel = extractBechdel(message, normalizedMessage);

    if(extractedBechdel) {
        const bechdelChanged =
            preferences.bechdelMin !== extractedBechdel.bechdelMin ||
            chatState.skippedSlots.bechdel !== extractedBechdel.skipped;

        preferences.bechdelMin = extractedBechdel.bechdelMin;
        chatState.skippedSlots.bechdel = extractedBechdel.skipped;

        if(bechdelChanged) {
            chatState.lastUpdatedSlot = "bechdel";
            changedSlots.push("bechdel");
        }

        recognizedSlots.add("bechdel");
    }

    let skippedPendingSlot = null;

    if(
        chatState.pendingSlot &&
        !recognizedSlots.has(chatState.pendingSlot) &&
        SKIP_PATTERNS.some((pattern) => pattern.test(normalizedMessage))
    ) {
        chatState.skippedSlots[chatState.pendingSlot] = true;

        if(chatState.pendingSlot === "genre") setRequiredGenres(preferences, []);
        if(chatState.pendingSlot === "actor") preferences.actor = null;
        if(chatState.pendingSlot === "rating") preferences.rating = null;
        if(chatState.pendingSlot === "runtime") {
            preferences.runtimeMinMinutes = null;
            preferences.runtimeMaxMinutes = null;
        }
        if(chatState.pendingSlot === "year") {
            preferences.yearMin = null;
            preferences.yearMax = null;
        }
        if(chatState.pendingSlot === "bechdel") preferences.bechdelMin = null;

        skippedPendingSlot = chatState.pendingSlot;
        chatState.lastUpdatedSlot = chatState.pendingSlot;
    }

    return {
        changedSlots,
        recognizedSlots,
        skippedPendingSlot,
        conflict
    };
}

function isResetCommand(message) {
    return RESET_PATTERNS.some((pattern) => pattern.test(message));
}

function getFallbackPrompt(slot) {
    if(slot === "genre") {
        return "Try a genre like action, comedy, drama, horror, or sci-fi. You can also say something like \"anything except horror\".";
    }

    if(slot === "actor") {
        return "Try an actor name like Tom Cruise, Meryl Streep, or Denzel Washington. You can also say \"without Tom Cruise\".";
    }

    if(slot === "rating") {
        return "Try something like \"above 7\" or \"high rating\".";
    }

    if(slot === "runtime") {
        return "Try something like \"under 2 hours\", \"over 2 hours\", or \"at least 90 minutes\".";
    }

    if(slot === "bechdel") {
        return "You can say \"pass the Bechdel Test\", \"Bechdel 3\", or \"ignore it\".";
    }

    if(slot === "year") {
        return "Try something like \"from 2004\", \"between 1995 and 2005\", or \"from the 90s\".";
    }

    return "Tell me a genre, actor, year, runtime, rating, or Bechdel preference and I'll narrow it down.";
}

function buildConflictMessage(conflict) {
    if(!conflict) {
        return null;
    }

    if(conflict.slot === "actor") {
        return `I heard both wanting and avoiding ${conflict.value}. Please say either "with ${conflict.value}" or "without ${conflict.value}".`;
    }

    if(conflict.slot === "genre") {
        const loweredGenre = conflict.value.toLowerCase();
        return `I heard both wanting and avoiding ${loweredGenre}. Please say either "${loweredGenre}" or "not ${loweredGenre}".`;
    }

    return "I heard conflicting preferences there. Please restate that part a little more clearly.";
}

function getQuestionPrompt(slot, totalMatches) {
    if(slot === "genre") {
        return totalMatches > 250
            ? "That still leaves a lot of options. What genre are you in the mood for?"
            : "What genre are you in the mood for?";
    }

    if(slot === "rating") {
        return totalMatches > 250
            ? "That still leaves a lot of options. What minimum IMDb rating should I aim for?"
            : "What minimum IMDb rating should I aim for?";
    }

    if(slot === "runtime") {
        return totalMatches > 250
            ? "Want to narrow it by runtime: under 2 hours, or something longer?"
            : "Do you want something under 2 hours, or something longer?";
    }

    if(slot === "actor") {
        return totalMatches > 120
            ? "If you want, we can narrow it further with an actor. Anyone in mind?"
            : "Any actor you want to watch?";
    }

    if(slot === "bechdel") {
        return "Should it pass the Bechdel Test?";
    }

    if(slot === "year") {
        return totalMatches > 250
            ? "That still leaves a lot of options. Any release year or decade you want, like 2004 or the 90s?"
            : "Any release year or decade you want, like 2004 or the 90s?";
    }

    return "Tell me a little more about what you want, and I'll narrow it down.";
}

function getNextQuestionScore(slot, totalMatches) {
    const preferences = chatState.preferences;
    const hasGenre = getRequiredGenres(preferences).length > 0;
    const hasActor = Boolean(preferences.actor);
    const hasRating = preferences.rating !== null;
    const hasRuntime = hasRuntimePreference(preferences);
    const hasYear = hasYearPreference(preferences);
    const hasBechdel = preferences.bechdelMin !== null;
    const veryBroad = totalMatches > 500;

    if(slot === "genre" && !hasGenre) {
        let score = 120;

        if(!hasActor) score += 40;
        if(hasRating || hasRuntime || hasBechdel) score += 20;
        if(veryBroad) score += 15;

        return score;
    }

    if(slot === "rating" && !hasRating) {
        let score = 90;

        if(hasGenre || hasActor) score += 20;
        if(veryBroad) score += 15;
        if(!hasGenre && !hasActor) score -= 25;

        return score;
    }

    if(slot === "runtime" && !hasRuntime) {
        let score = 80;

        if(hasGenre || hasActor || hasRating) score += 15;
        if(veryBroad) score += 10;
        if(!hasGenre && !hasActor) score -= 15;

        return score;
    }

    if(slot === "year" && !hasYear) {
        let score = 70;

        if(hasGenre || hasActor || hasRating) score += 15;
        if(veryBroad) score += 10;
        if(!hasGenre && !hasActor) score -= 10;

        return score;
    }

    if(slot === "actor" && !hasActor) {
        let score = 45;

        if(hasGenre) score += 10;
        if(hasRating && hasRuntime) score += 20;
        if(veryBroad) score += 10;
        if(!hasRating) score -= 15;
        if(!hasRuntime) score -= 10;

        return score;
    }

    if(slot === "bechdel" && !hasBechdel) {
        let score = 35;

        if(hasGenre && hasRating) score += 10;
        if(!hasGenre) score -= 15;
        if(!hasRating && !hasRuntime && !hasActor) score -= 10;

        return score;
    }

    return -Infinity;
}

function chooseNextQuestion(totalMatches) {
    const preferences = chatState.preferences;
    const skippedSlots = chatState.skippedSlots;

    if(!hasAnyCriteria(preferences)) {
        return {
            slot: "genre",
            text: "Tell me a genre or an actor you want, and I'll narrow it down."
        };
    }

    if(totalMatches <= CHAT_RESULTS_THRESHOLD) {
        return null;
    }

    const candidateSlots = [
        "genre",
        "rating",
        "runtime",
        "year",
        "actor",
        "bechdel"
    ].filter((slot) => !skippedSlots[slot]);

    let bestSlot = null;
    let bestScore = -Infinity;

    for(const slot of candidateSlots) {
        const score = getNextQuestionScore(slot, totalMatches);

        if(score > bestScore) {
            bestScore = score;
            bestSlot = slot;
        }
    }

    if(!bestSlot || bestScore === -Infinity) {
        return null;
    }

    return {
        slot: bestSlot,
        text: getQuestionPrompt(bestSlot, totalMatches)
    };
}

function buildNoResultsMessage(slot) {
    if(slot === "actor") {
        return "That combination looks too narrow. The actor preference is probably the tightest one right now. Want to change it, or tell me to ignore it?";
    }

    if(slot === "genre") {
        if(getRequiredGenres(chatState.preferences).length > 1) {
            return "That genre combination looks too narrow. Want to remove one genre or try a different combination?";
        }

        return "That combination looks too narrow. The genre preference is probably the tightest one right now. Want to change it or relax it?";
    }

    if(slot === "rating") {
        return "That combination looks too narrow. Want to lower the minimum IMDb rating a little?";
    }

    if(slot === "runtime") {
        return "That combination looks too narrow. Want to broaden the runtime a bit?";
    }

    if(slot === "year") {
        return "That combination looks too narrow. Want to try a different year or widen the range a little?";
    }

    if(slot === "bechdel") {
        return "That combination looks too narrow. Want to lower the Bechdel requirement or tell me to ignore it?";
    }

    return "That combination looks too narrow. Try relaxing the year, actor, genre, runtime, rating, or Bechdel preference, and I'll adjust.";
}

function chooseRelaxationSlot(changedSlots) {
    const preferences = chatState.preferences;
    const changedSet = new Set(changedSlots);
    const candidates = [];
    const requiredGenres = getRequiredGenres(preferences);

    if(preferences.actor || preferences.excludedActors.length > 0) {
        candidates.push({
            slot: "actor",
            score: 90 + (preferences.excludedActors.length * 10) +
                (changedSet.has("actor") ? 25 : 0) +
                (chatState.lastUpdatedSlot === "actor" ? 10 : 0)
        });
    }

    if(preferences.rating !== null) {
        let score = 55;

        if(preferences.rating >= 8) score += 25;
        else if(preferences.rating >= 7.5) score += 15;
        else if(preferences.rating >= 7) score += 10;

        candidates.push({
            slot: "rating",
            score: score +
                (changedSet.has("rating") ? 25 : 0) +
                (chatState.lastUpdatedSlot === "rating" ? 10 : 0)
        });
    }

    if(hasRuntimePreference(preferences)) {
        let score = preferences.runtimeMinMinutes !== null && preferences.runtimeMaxMinutes !== null ? 70 : 55;

        if(preferences.runtimeMinMinutes !== null && preferences.runtimeMinMinutes >= 150) score += 10;
        if(preferences.runtimeMaxMinutes !== null && preferences.runtimeMaxMinutes <= 100) score += 10;

        candidates.push({
            slot: "runtime",
            score: score +
                (changedSet.has("runtime") ? 25 : 0) +
                (chatState.lastUpdatedSlot === "runtime" ? 10 : 0)
        });
    }

    if(hasYearPreference(preferences)) {
        const hasExactYear = preferences.yearMin !== null && preferences.yearMax !== null && preferences.yearMin === preferences.yearMax;
        const rangeWidth = preferences.yearMin !== null && preferences.yearMax !== null
            ? preferences.yearMax - preferences.yearMin
            : null;
        let score = hasExactYear ? 75 : 55;

        if(rangeWidth !== null && rangeWidth <= 5) score += 10;

        candidates.push({
            slot: "year",
            score: score +
                (changedSet.has("year") ? 25 : 0) +
                (chatState.lastUpdatedSlot === "year" ? 10 : 0)
        });
    }

    if(preferences.bechdelMin !== null) {
        candidates.push({
            slot: "bechdel",
            score: 40 + (preferences.bechdelMin * 10) +
                (changedSet.has("bechdel") ? 25 : 0) +
                (chatState.lastUpdatedSlot === "bechdel" ? 10 : 0)
        });
    }

    if(requiredGenres.length > 0 || preferences.excludedGenres.length > 0) {
        candidates.push({
            slot: "genre",
            score: 35 + (preferences.excludedGenres.length * 10) + (Math.max(0, requiredGenres.length - 1) * 20) +
                (changedSet.has("genre") ? 25 : 0) +
                (chatState.lastUpdatedSlot === "genre" ? 10 : 0)
        });
    }

    candidates.sort((left, right) => right.score - left.score);

    if(candidates.length > 0) {
        return candidates[0].slot;
    }

    return chatState.lastUpdatedSlot;
}

async function sendPrompt() {
    const message = input.value.trim();

    if(!message) return;

    input.value = "";

    addUserMessage(message);

    await chatDataPromise;
    await handleConversation(message);
}

function addUserMessage(message) {
    const bubble = document.createElement("div");
    bubble.className = "user-message";
    bubble.textContent = message;

    chatContainer.appendChild(bubble);
    chatContainer.scrollTop = chatContainer.scrollHeight;
}

async function addBotMessage(text) {
    showTyping();

    await new Promise((resolve) => setTimeout(resolve, 900));

    hideTyping();

    const bubble = document.createElement("div");
    bubble.className = "chat-message";
    bubble.textContent = text;

    chatContainer.appendChild(bubble);
    chatContainer.scrollTop = chatContainer.scrollHeight;
}

async function showMovieResults(movies, totalMatches) {
    if(!movies || movies.length === 0){
        await addBotMessage("I'm sorry, but I couldn't find any movies that match your criteria.");
        return;
    }

    let intro;

    if(totalMatches <= movies.length) {
        intro = `I found ${totalMatches} match${totalMatches === 1 ? "" : "es"}. Here ${totalMatches === 1 ? "it is" : "they are"}:`;
    } else if(movies.length === 1) {
        intro = `I found ${totalMatches} matches. Here is one strong option:`;
    } else {
        intro = `I found ${totalMatches} matches. Here are ${movies.length} strong options:`;
    }

    await addBotMessage(intro);

    const container = document.createElement("div");
    container.className = "chat-response";

    movies.forEach((movie) => {
        const card = document.createElement("div");
        card.className = "chat-movie";

        const img = document.createElement("img");
        img.src = `${API_BASE}/image/${movie.normalized_id}`;
        img.alt = movie.name;

        const title = document.createElement("p");
        title.textContent = `${movie.name} (${movie.year})`;

        card.appendChild(img);
        card.appendChild(title);

        card.addEventListener("click", () => {
            window.location.href = `movie.html?id=${movie._id}`;
        });

        container.appendChild(card);
    });

    chatContainer.appendChild(container);
    chatContainer.scrollTop = chatContainer.scrollHeight;
}

async function fetchMovies() {
    const response = await fetch(`${API_BASE}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(chatState.preferences)
    });

    const data = await response.json();

    return {
        movies: Array.isArray(data.movies) ? data.movies : [],
        totalMatches: Number.isFinite(data.totalMatches) ? data.totalMatches : 0,
        error: data.error || null
    };
}

async function handleConversation(message) {
    if(isResetCommand(message)) {
        resetConversation();
        await addBotMessage("All right, let's start over. What are you interested in?");
        return;
    }

    const parseResult = applyUserMessage(message);

    if(parseResult.conflict) {
        chatState.pendingSlot = parseResult.conflict.slot;
        chatState.pendingSlotMode = "clarify";
        await addBotMessage(buildConflictMessage(parseResult.conflict));
        return;
    }

    if(
        chatState.pendingSlot &&
        parseResult.changedSlots.length === 0 &&
        !parseResult.recognizedSlots.has(chatState.pendingSlot) &&
        !parseResult.skippedPendingSlot
    ) {
        await addBotMessage(getFallbackPrompt(chatState.pendingSlot));
        return;
    }

    if(!hasAnyCriteria(chatState.preferences)) {
        chatState.pendingSlot = "genre";
        chatState.pendingSlotMode = "narrow";
        await addBotMessage("Tell me a genre or an actor you want, and I'll narrow it down.");
        return;
    }

    let result;

    try {
        result = await fetchMovies();
    } catch (error) {
        console.error("Failed to fetch chat matches", error);
        await addBotMessage("I ran into a problem while looking for matches. Please try again.");
        return;
    }

    if(result.error) {
        await addBotMessage("I ran into a problem while looking for matches. Please try again.");
        return;
    }

    if(result.totalMatches === 0) {
        const relaxationSlot = chooseRelaxationSlot(parseResult.changedSlots);
        chatState.pendingSlot = relaxationSlot;
        chatState.pendingSlotMode = "relax";
        await addBotMessage(buildNoResultsMessage(relaxationSlot));
        return;
    }

    if(result.totalMatches <= CHAT_RESULTS_THRESHOLD) {
        await showMovieResults(result.movies, result.totalMatches);
        resetConversation();
        return;
    }

    const nextQuestion = chooseNextQuestion(result.totalMatches);

    if(nextQuestion) {
        chatState.pendingSlot = nextQuestion.slot;
        chatState.pendingSlotMode = "narrow";
        await addBotMessage(nextQuestion.text);
        return;
    }

    await showMovieResults(result.movies, result.totalMatches);
    resetConversation();
}

function showTyping() {
    typingBubble = document.createElement("div");
    typingBubble.className = "chat-message typing";

    typingBubble.innerHTML = `
        <span></span>
        <span></span>
        <span></span>
    `;

    chatContainer.appendChild(typingBubble);
    chatContainer.scrollTop = chatContainer.scrollHeight;
}

function hideTyping() {
    if(typingBubble) {
        typingBubble.remove();
        typingBubble = null;
    }
}

addBotMessage("Hello! I can help you find a movie. What are you interested in?");
