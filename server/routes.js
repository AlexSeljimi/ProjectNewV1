const fs = require("node:fs"); // Used to read files
const path = require("node:path"); // Used for filepath

// Function for checking if given number from user is a positive number
function parsePositiveNumber(value) {
    // Check if the value is missing
    if(value === null || value === undefined) {
        return null;
    }

    // Check if the value is a empty string
    if(typeof value === "string" && value.trim() === "") {
        return null;
    }

    // Convert the input value to a number
    const number = Number(value);

    // Return null if the number is not a valid number
    if(!Number.isFinite(number) || number < 0) {
        return null;
    }

    return number;
}

// Limits a number so that it cannot be under min or over max
function limitNumberToRange(value, min, max) {
    if(value === null) {
        return null;
    }

    return Math.max(min, Math.min(max, value));
}

// Checks if the given year from the user is within the valid range and is a valid number
function validateYear(value) {
    if(value === null || value === undefined) {
        return null;
    }

    if(typeof value === "string" && value.trim() === "") {
        return null;
    }

    const number = Number(value);

    // Not older than 1800 and not newer than 2100
    if(!Number.isInteger(number) || number < 1800 || number > 2100) {
        return null;
    }

    return number;
}
// Trims a array of strings
// Removes empty whitespace
// Removes non string values
// Removes empty values from user input
// Removes duplicates
function cleanStringArray(values) {
    if(!Array.isArray(values)) {
        return [];
    }

    const normalized = []; // Result array
    const seen = new Set(); // Is used to track duplicates

    for(const value of values) {
        if(typeof value !== "string") {
            continue;
        }

        const trimmed = value.trim();

        // Skip empty strings and duplicates
        if(!trimmed || seen.has(trimmed)) {
            continue;
        }

        seen.add(trimmed);
        normalized.push(trimmed);
    }

    return normalized;
}
// Function for returning a clean array that later can be used for the chat preferences
// It supports both when a single genre is provided as a string and when multiple genres are provided as an array, it converts them into a array in both cases
function getSelectedGenres(preferences) {
    const requiredGenres = cleanStringArray(preferences.requiredGenres);

    if(requiredGenres.length > 0) {
        return requiredGenres;
    }

    if(typeof preferences.genre === "string" && preferences.genre.trim()) {
        return [preferences.genre.trim()];
    }

    return [];
}

// Function for extracting runtime minutes from a string like "50 min"
function extractRuntimeMinutes(runtime) {
    if(typeof runtime !== "string") {
        return null;
    }

    const match = runtime.match(/(\d+)/);

    if(match) {
        return Number(match[1]);
    }

    return null;
}

// Function for validating user preferences entered by the user
// It ensures that all the preferences are safe, valid and in the correct format before they are used for database filtering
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

    normalized.requiredGenres = getSelectedGenres(preferences);

    if(normalized.requiredGenres.length > 0) {
        normalized.genre = normalized.requiredGenres[0];
    } else {
        normalized.genre = null;
    }

    if(typeof preferences.actor === "string" && preferences.actor.trim()) {
        normalized.actor = preferences.actor.trim();
    }

    const excludedGenres = cleanStringArray(preferences.excludedGenres);
    for(const genre of excludedGenres) {
        if(!normalized.requiredGenres.includes(genre)) {
            normalized.excludedGenres.push(genre);
        }
    }

    const excludedActors = cleanStringArray(preferences.excludedActors);
    for(const actor of excludedActors) {
        if(actor !== normalized.actor) {
            normalized.excludedActors.push(actor);
        }
    }

    // Limit rating to 0-10
    normalized.rating = limitNumberToRange(parsePositiveNumber(preferences.rating), 0, 10);
    // Set runtime limits, min and max
    normalized.runtimeMinMinutes = parsePositiveNumber(preferences.runtimeMinMinutes);
    normalized.runtimeMaxMinutes = parsePositiveNumber(preferences.runtimeMaxMinutes);
    // Limit bechdel score to 0-3
    normalized.bechdelMin = limitNumberToRange(parsePositiveNumber(preferences.bechdelMin), 0, 3);
    // Validate year range
    normalized.yearMin = validateYear(preferences.yearMin);
    normalized.yearMax = validateYear(preferences.yearMax);

    // Handle special cases when user enters "under 2 hours" or "over 2 hours"
    if(normalized.runtimeMinMinutes === null && normalized.runtimeMaxMinutes === null) {
        if(preferences.runtime === 120) {
            normalized.runtimeMaxMinutes = 120;
        }

        if(preferences.runtime === 999) {
            normalized.runtimeMinMinutes = 120;
        }
    }

    // Handles case when user choose "yes" or "no" for passing the bechdel test 
    // It sets the min to 2 if the user input is yes
    if(normalized.bechdelMin === null && preferences.bechdel === true) {
        normalized.bechdelMin = 2;
    }

    // It sets the max to 1 if the user input is no
    if(preferences.bechdel === false) {
        normalized.bechdelMax = 1;
    }

    // If runtime min is greater than max, then swap
    if(normalized.runtimeMinMinutes !== null && normalized.runtimeMaxMinutes !== null && normalized.runtimeMinMinutes > normalized.runtimeMaxMinutes) {
        const currentMin = normalized.runtimeMinMinutes;
        normalized.runtimeMinMinutes = normalized.runtimeMaxMinutes;
        normalized.runtimeMaxMinutes = currentMin;
    }

    // If input value for min year is greater than max, then swap
    if(normalized.yearMin !== null && normalized.yearMax !== null && normalized.yearMin > normalized.yearMax) {
        const currentMin = normalized.yearMin;
        normalized.yearMin = normalized.yearMax;
        normalized.yearMax = currentMin;
    }

    return normalized;
}

// Checks if a movie matches the users preferences that wwas entered in the chat
function isMovieValid(movie, preferences) {
    let runtimeMinutes = null;

    if(preferences.runtimeMinMinutes !== null || preferences.runtimeMaxMinutes !== null) {
        runtimeMinutes = extractRuntimeMinutes(movie.runtime);
    }

    if(preferences.runtimeMinMinutes !== null) {
        if(runtimeMinutes === null || runtimeMinutes < preferences.runtimeMinMinutes) {
            return false;
        }
    }

    if(preferences.runtimeMaxMinutes !== null) {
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

    // If all checks pass, then the movie is valid
    return true;
}

// Sort movies based on rating, votes, year and name
function sortChatMovies(left, right) {
    let rightRating = 0;
    if(right.rating !== null && right.rating !== undefined) {
        rightRating = right.rating;
    }

    let leftRating = 0;
    if(left.rating !== null && left.rating !== undefined) {
        leftRating = left.rating;
    }

    if(rightRating !== leftRating) {
        return rightRating - leftRating;
    }

    let rightVotes = 0;
    if(right.votes !== null && right.votes !== undefined) {
        rightVotes = right.votes;
    }

    let leftVotes = 0;
    if(left.votes !== null && left.votes !== undefined) {
        leftVotes = left.votes;
    }

    if(rightVotes !== leftVotes) {
        return rightVotes - leftVotes;
    }

    let rightYear = 0;
    if(right.year !== null && right.year !== undefined) {
        rightYear = right.year;
    }

    let leftYear = 0;
    if(left.year !== null && left.year !== undefined) {
        leftYear = left.year;
    }

    if(rightYear !== leftYear) {
        return rightYear - leftYear;
    }

    return left.name.localeCompare(right.name);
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
            .aggregate([
                { $sample: { size: 50 } },
                {
                    $project: {
                        _id: 1,
                        normalized_id: 1,
                        name: 1,
                        year: 1,
                        genre: 1,
                        rating: 1
                    }
                }
            ])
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

        const sortedGenres = Array.from(genreList);
        sortedGenres.sort((left, right) => left.localeCompare(right));

        const sortedActors = Array.from(actorList);
        sortedActors.sort((left, right) => left.localeCompare(right));

        return res.end(JSON.stringify({
            genres: sortedGenres,
            actors: sortedActors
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

                const filteredMovies = [];

                for(const movie of aggregatedMovies) {
                    if(isMovieValid(movie, preferences)) {
                        filteredMovies.push(movie);
                    }
                }

                filteredMovies.sort(sortChatMovies);

                const totalMatches = filteredMovies.length;
                const movies = [];
                const movieLimit = Math.min(filteredMovies.length, 4);

                for(let index = 0; index < movieLimit; index += 1) {
                    const movie = filteredMovies[index];

                    movies.push({
                        _id: movie._id,
                        normalized_id: movie.normalized_id,
                        name: movie.name,
                        year: movie.year,
                        genre: movie.genre,
                        rating: movie.rating,
                        bechdel_score: movie.bechdel_score
                    });
                }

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
