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
        actor: null,
        rating: null,
        runtimeMinMinutes: null,
        runtimeMaxMinutes: null,
        bechdelMin: null
    };
}

function createSkippedSlots() {
    return {
        genre: false,
        actor: false,
        rating: false,
        runtime: false,
        bechdel: false
    };
}

function createInitialChatState() {
    return {
        preferences: createEmptyPreferences(),
        skippedSlots: createSkippedSlots(),
        pendingSlot: null,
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

function hasAnyCriteria(preferences) {
    return Boolean(
        preferences.genre ||
        preferences.actor ||
        preferences.rating !== null ||
        preferences.bechdelMin !== null ||
        hasRuntimePreference(preferences)
    );
}

function extractGenre(normalizedMessage) {
    for(const alias of GENRE_ALIASES) {
        if(containsPhrase(normalizedMessage, alias.phrase)) {
            return alias.genre;
        }
    }

    for(const genre of genreMatchers) {
        if(containsPhrase(normalizedMessage, genre.normalized)) {
            return genre.value;
        }
    }

    return null;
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

    if(/\b(high imdb rating|high rating|highly rated|great rating|really good rating|well rated)\b/i.test(message)) {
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

    const extractedGenre = extractGenre(normalizedMessage);

    if(extractedGenre && preferences.genre !== extractedGenre) {
        preferences.genre = extractedGenre;
        chatState.skippedSlots.genre = false;
        chatState.lastUpdatedSlot = "genre";
        changedSlots.push("genre");
        recognizedSlots.add("genre");
    } else if(extractedGenre) {
        recognizedSlots.add("genre");
    }

    const extractedActor = extractActor(normalizedMessage);

    if(extractedActor && preferences.actor !== extractedActor) {
        preferences.actor = extractedActor;
        chatState.skippedSlots.actor = false;
        chatState.lastUpdatedSlot = "actor";
        changedSlots.push("actor");
        recognizedSlots.add("actor");
    } else if(extractedActor) {
        recognizedSlots.add("actor");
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

        if(chatState.pendingSlot === "genre") preferences.genre = null;
        if(chatState.pendingSlot === "actor") preferences.actor = null;
        if(chatState.pendingSlot === "rating") preferences.rating = null;
        if(chatState.pendingSlot === "runtime") {
            preferences.runtimeMinMinutes = null;
            preferences.runtimeMaxMinutes = null;
        }
        if(chatState.pendingSlot === "bechdel") preferences.bechdelMin = null;

        skippedPendingSlot = chatState.pendingSlot;
        chatState.lastUpdatedSlot = chatState.pendingSlot;
    }

    return {
        changedSlots,
        recognizedSlots,
        skippedPendingSlot
    };
}

function isResetCommand(message) {
    return RESET_PATTERNS.some((pattern) => pattern.test(message));
}

function getFallbackPrompt(slot) {
    if(slot === "genre") {
        return "Try a genre like action, comedy, drama, horror, or sci-fi.";
    }

    if(slot === "actor") {
        return "Try an actor name like Tom Cruise, Meryl Streep, or Denzel Washington.";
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

    return "Tell me a genre, actor, runtime, rating, or Bechdel preference and I'll narrow it down.";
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

    if(totalMatches > CHAT_RESULTS_THRESHOLD && preferences.actor && !preferences.genre && !skippedSlots.genre) {
        return {
            slot: "genre",
            text: "What genre are you in the mood for?"
        };
    }

    if(totalMatches > CHAT_RESULTS_THRESHOLD && preferences.genre && !preferences.actor && !skippedSlots.actor) {
        return {
            slot: "actor",
            text: "Any actor you want to watch?"
        };
    }

    if(totalMatches > CHAT_RESULTS_THRESHOLD && !preferences.genre && !preferences.actor && !skippedSlots.genre) {
        return {
            slot: "genre",
            text: "What genre are you in the mood for?"
        };
    }

    if(totalMatches > CHAT_RESULTS_THRESHOLD && preferences.rating === null && !skippedSlots.rating) {
        return {
            slot: "rating",
            text: "What minimum IMDb rating should I aim for?"
        };
    }

    if(totalMatches > CHAT_RESULTS_THRESHOLD && !hasRuntimePreference(preferences) && !skippedSlots.runtime) {
        return {
            slot: "runtime",
            text: "Do you want something under 2 hours, or something longer?"
        };
    }

    if(totalMatches > CHAT_RESULTS_THRESHOLD && preferences.bechdelMin === null && !skippedSlots.bechdel) {
        return {
            slot: "bechdel",
            text: "Should it pass the Bechdel Test?"
        };
    }

    return null;
}

function buildNoResultsMessage(slot) {
    if(slot === "actor") {
        return "I couldn't find a match with that actor and the other filters. Try a different actor or tell me to ignore the actor.";
    }

    if(slot === "genre") {
        return "I couldn't find a match in that genre with the other filters. Try another genre.";
    }

    if(slot === "rating") {
        return "I couldn't find a match with that rating floor. Try lowering the minimum IMDb rating a bit.";
    }

    if(slot === "runtime") {
        return "I couldn't find a match with that runtime filter. Try broadening the runtime a little.";
    }

    if(slot === "bechdel") {
        return "I couldn't find a match with that Bechdel requirement. Try lowering it or tell me to ignore it.";
    }

    return "I couldn't find a movie with that combination. Try changing the actor, genre, runtime, rating, or Bechdel preference.";
}

function chooseRelaxationSlot(changedSlots) {
    const candidates = [...changedSlots].reverse();

    for(const slot of candidates) {
        if(slot) {
            return slot;
        }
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
