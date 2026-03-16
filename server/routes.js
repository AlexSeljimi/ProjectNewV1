const fs = require("node:fs");
const path = require("node:path");

function parsePositiveNumber(value) {
    if(value === null || value === undefined) {
        return null;
    }

    if(typeof value === "string" && value.trim() === "") {
        return null;
    }

    const number = Number(value);

    if(!Number.isFinite(number) || number < 0) {
        return null;
    }

    return number;
}

function clampNumber(value, min, max) {
    if(value === null) {
        return null;
    }

    return Math.max(min, Math.min(max, value));
}

function parseYearNumber(value) {
    if(value === null || value === undefined) {
        return null;
    }

    if(typeof value === "string" && value.trim() === "") {
        return null;
    }

    const number = Number(value);

    if(!Number.isInteger(number) || number < 1800 || number > 2100) {
        return null;
    }

    return number;
}

function normalizeStringArray(values) {
    if(!Array.isArray(values)) {
        return [];
    }

    const normalized = [];
    const seen = new Set();

    for(const value of values) {
        if(typeof value !== "string") {
            continue;
        }

        const trimmed = value.trim();

        if(!trimmed || seen.has(trimmed)) {
            continue;
        }

        seen.add(trimmed);
        normalized.push(trimmed);
    }

    return normalized;
}

function getNormalizedRequiredGenres(preferences) {
    const requiredGenres = normalizeStringArray(preferences.requiredGenres);

    if(requiredGenres.length > 0) {
        return requiredGenres;
    }

    if(typeof preferences.genre === "string" && preferences.genre.trim()) {
        return [preferences.genre.trim()];
    }

    return [];
}

function parseRuntimeMinutes(runtime) {
    if(typeof runtime !== "string") {
        return null;
    }

    const match = runtime.match(/(\d+)/);
    return match ? Number(match[1]) : null;
}

function normalizeChatPreferences(preferences = {}) {
    const normalized = {
        genre: null,
        requiredGenres: [],
        excludedGenres: [],
        actor: null,
        excludedActors: [],
        rating: null,
        runtimeMinMinutes: null,
        runtimeMaxMinutes: null,
        bechdelMin: null,
        bechdelMax: null,
        yearMin: null,
        yearMax: null
    };

    normalized.requiredGenres = getNormalizedRequiredGenres(preferences);
    normalized.genre = normalized.requiredGenres[0] ?? null;

    if(typeof preferences.actor === "string" && preferences.actor.trim()) {
        normalized.actor = preferences.actor.trim();
    }

    normalized.excludedGenres = normalizeStringArray(preferences.excludedGenres)
        .filter((genre) => !normalized.requiredGenres.includes(genre));
    normalized.excludedActors = normalizeStringArray(preferences.excludedActors)
        .filter((actor) => actor !== normalized.actor);

    normalized.rating = clampNumber(parsePositiveNumber(preferences.rating), 0, 10);
    normalized.runtimeMinMinutes = parsePositiveNumber(preferences.runtimeMinMinutes);
    normalized.runtimeMaxMinutes = parsePositiveNumber(preferences.runtimeMaxMinutes);
    normalized.bechdelMin = clampNumber(parsePositiveNumber(preferences.bechdelMin), 0, 3);
    normalized.yearMin = parseYearNumber(preferences.yearMin);
    normalized.yearMax = parseYearNumber(preferences.yearMax);

    if(normalized.runtimeMinMinutes === null && normalized.runtimeMaxMinutes === null) {
        if(preferences.runtime === 120) {
            normalized.runtimeMaxMinutes = 120;
        }

        if(preferences.runtime === 999) {
            normalized.runtimeMinMinutes = 120;
        }
    }

    if(normalized.bechdelMin === null && preferences.bechdel === true) {
        normalized.bechdelMin = 2;
    }

    if(preferences.bechdel === false) {
        normalized.bechdelMax = 1;
    }

    if(
        normalized.runtimeMinMinutes !== null &&
        normalized.runtimeMaxMinutes !== null &&
        normalized.runtimeMinMinutes > normalized.runtimeMaxMinutes
    ) {
        const currentMin = normalized.runtimeMinMinutes;
        normalized.runtimeMinMinutes = normalized.runtimeMaxMinutes;
        normalized.runtimeMaxMinutes = currentMin;
    }

    if(
        normalized.yearMin !== null &&
        normalized.yearMax !== null &&
        normalized.yearMin > normalized.yearMax
    ) {
        const currentMin = normalized.yearMin;
        normalized.yearMin = normalized.yearMax;
        normalized.yearMax = currentMin;
    }

    return normalized;
}

function movieMatchesChatPreferences(movie, preferences) {
    if(preferences.runtimeMinMinutes !== null) {
        const runtimeMinutes = parseRuntimeMinutes(movie.runtime);

        if(runtimeMinutes === null || runtimeMinutes < preferences.runtimeMinMinutes) {
            return false;
        }
    }

    if(preferences.runtimeMaxMinutes !== null) {
        const runtimeMinutes = parseRuntimeMinutes(movie.runtime);

        if(runtimeMinutes === null || runtimeMinutes > preferences.runtimeMaxMinutes) {
            return false;
        }
    }

    if(preferences.bechdelMin !== null) {
        if(movie.bechdel_score === null || movie.bechdel_score < preferences.bechdelMin) {
            return false;
        }
    }

    if(preferences.bechdelMax !== null) {
        if(movie.bechdel_score !== null && movie.bechdel_score > preferences.bechdelMax) {
            return false;
        }
    }

    return true;
}

function sortChatMovies(left, right) {
    return (right.rating ?? 0) - (left.rating ?? 0) ||
        (right.votes ?? 0) - (left.votes ?? 0) ||
        (right.year ?? 0) - (left.year ?? 0) ||
        left.name.localeCompare(right.name);
}

async function handleRequest(req, res, db) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");

    if(req.method === "OPTIONS") {
        res.statusCode = 204;
        return res.end();
    }

    const parsedUrl = new URL(req.url, `http://${req.headers.host}`);
    const pathname = parsedUrl.pathname;

    // To get all data on movies with a limit
    if(req.method === "GET" && pathname === "/movies") {
        const movies = await db.collection("imdb")
            .find(
                {},
                {
                    projection: {
                        _id: 1,
                        normalized_id: 1,
                        name: 1,
                        year: 1,
                        genre: 1,
                        rating: 1
                    }
                }
            )
            .limit(50)
            .toArray();

        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json");
        return res.end(JSON.stringify(movies));
    }

    // Detailed view of one movie with relevant information + bechdel score
    if(req.method === "GET" && pathname.startsWith("/movie/")) {
        const imdbId = pathname.split("/")[2];

        const movie = await db.collection("imdb").aggregate([
            { $match: { _id: imdbId } },
            {
                $lookup: {
                    from: "bechdel",
                    localField: "normalized_id",
                    foreignField: "normalized_imdb_id",
                    as: "bechdel_data"
                }
            },
            {
                $project: {
                    _id: 1,
                    normalized_id: 1,
                    title: "$name",
                    year: 1,
                    genre: 1,
                    runtime: 1,
                    description: 1,
                    director: 1,
                    actors: "$star",
                    imdb_rating: "$rating",
                    bechdel_score: {
                        $cond: {
                            if: { $gt: [{ $size: "$bechdel_data" }, 0] },
                            then: { $arrayElemAt: ["$bechdel_data.rating", 0] },
                            else: null
                        }
                    }
                }
            }
        ]).toArray();

        if(!movie.length) {
            res.statusCode = 404;
            return res.end("Movie not found");
        }

        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json");
        return res.end(JSON.stringify(movie[0]));
    }

    if(req.method === "GET" && pathname.startsWith("/image/")) {
        const normalizedID = pathname.split("/")[2];

        const imagePath = path.join(__dirname, "../client/media", normalizedID + ".png");
        const placeholderPath = path.join(__dirname, "../client/media", "placeholder.png");

        fs.readFile(imagePath, (err, data) => {
            // If there is no image to given normalized Id
            if(err) {
                fs.readFile(placeholderPath, (err2, data2) => {
                    res.statusCode = 200;
                    res.setHeader("Content-Type", "image/png");
                    return res.end(data2);
                });
            // Show movie that matches the normalized Id
            } else {
                res.statusCode = 200;
                res.setHeader("Content-Type", "image/png");
                return res.end(data);
            }
        });
        return;
    }

    if(req.method === "GET" && pathname === "/search") {
        const query = parsedUrl.searchParams.get("query");

        if(!query || query.length < 3) {
            res.statusCode = 400;
            return res.end("Query must be at least 3 characters");
        }

        const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const prefixRegex = new RegExp("^" + escaped, "i");

        const movies = await db.collection("imdb").find(
            {
                name: {
                    $regex: prefixRegex
                }
            },
            {
                projection: {
                    _id: 1,
                    normalized_id: 1,
                    name: 1,
                    year: 1
                }
            }
        ).limit(20).toArray();

        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json");
        return res.end(JSON.stringify(movies));
    }

    // Get data from database for chat implementation
    if(req.method === "GET" && pathname === "/chat-data") {
        const genres = await db.collection("imdb").distinct("genre");
        const actors = await db.collection("imdb").distinct("star");

        const actorList = new Set();

        for(const actor of actors) {
            if(Array.isArray(actor)) {
                actor.forEach((entry) => actorList.add(entry));
            } else if(actor) {
                actorList.add(actor);
            }
        }

        const genreList = new Set();

        for(const genre of genres) {
            if(Array.isArray(genre)) {
                genre.forEach((entry) => genreList.add(entry));
            } else if(genre) {
                genreList.add(genre);
            }
        }

        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json");

        return res.end(JSON.stringify({
            genres: [...genreList].sort((left, right) => left.localeCompare(right)),
            actors: [...actorList].sort((left, right) => left.localeCompare(right))
        }));
    }

    // Chat endpoint for movie recommendations
    if(req.method === "POST" && pathname === "/chat") {
        let body = "";

        req.on("data", (chunk) => {
            body += chunk;
        });

        req.on("end", async () => {
            try {
                const preferences = normalizeChatPreferences(JSON.parse(body));

                const query = {};

                if(preferences.requiredGenres.length > 0 || preferences.excludedGenres.length > 0) {
                    query.genre = {};

                    if(preferences.requiredGenres.length > 0) {
                        query.genre.$all = preferences.requiredGenres;
                    }

                    if(preferences.excludedGenres.length > 0) {
                        query.genre.$nin = preferences.excludedGenres;
                    }
                }

                if(preferences.actor || preferences.excludedActors.length > 0) {
                    query.star = {};

                    if(preferences.actor) {
                        query.star.$in = [preferences.actor];
                    }

                    if(preferences.excludedActors.length > 0) {
                        query.star.$nin = preferences.excludedActors;
                    }
                }

                if(preferences.rating !== null) {
                    query.rating = { $gte: preferences.rating };
                }

                if(preferences.yearMin !== null || preferences.yearMax !== null) {
                    query.year = {};

                    if(preferences.yearMin !== null) {
                        query.year.$gte = preferences.yearMin;
                    }

                    if(preferences.yearMax !== null) {
                        query.year.$lte = preferences.yearMax;
                    }
                }

                const aggregatedMovies = await db.collection("imdb").aggregate([
                    { $match: query },
                    {
                        $lookup: {
                            from: "bechdel",
                            localField: "normalized_id",
                            foreignField: "normalized_imdb_id",
                            as: "bechdel_data"
                        }
                    },
                    {
                        $project: {
                            _id: 1,
                            normalized_id: 1,
                            name: 1,
                            year: 1,
                            genre: 1,
                            rating: 1,
                            runtime: 1,
                            votes: 1,
                            bechdel_score: {
                                $cond: {
                                    if: { $gt: [{ $size: "$bechdel_data" }, 0] },
                                    then: { $max: "$bechdel_data.rating" },
                                    else: null
                                }
                            }
                        }
                    }
                ]).toArray();

                const filteredMovies = aggregatedMovies
                    .filter((movie) => movieMatchesChatPreferences(movie, preferences))
                    .sort(sortChatMovies);

                const totalMatches = filteredMovies.length;
                const movies = filteredMovies.slice(0, 4).map((movie) => ({
                    _id: movie._id,
                    normalized_id: movie.normalized_id,
                    name: movie.name,
                    year: movie.year,
                    genre: movie.genre,
                    rating: movie.rating,
                    bechdel_score: movie.bechdel_score
                }));

                res.statusCode = 200;
                res.setHeader("Content-Type", "application/json");

                return res.end(JSON.stringify({ movies, totalMatches }));
            } catch (err) {
                console.error(err);

                res.statusCode = 500;
                res.setHeader("Content-Type", "application/json");
                return res.end(JSON.stringify({
                    movies: [],
                    totalMatches: 0,
                    error: "Chat failed"
                }));
            }
        });

        return;
    }

    res.statusCode = 404;
    res.end("Endpoint not found");
}

module.exports = { handleRequest };
