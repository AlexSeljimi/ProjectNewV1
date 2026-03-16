
async function loadMoviePage() {
    const parameters = new URLSearchParams(window.location.search);
    const imdbId = parameters.get("id");

    if(!imdbId) {
        return;
    }

    try {
        const response = await fetch(`${API_BASE}/movie/${imdbId}`);
        const movie = await response.json();

        document.getElementById("title").textContent = movie.title;
        document.getElementById("year").textContent = movie.year;
        document.getElementById("genre").textContent = movie.genre.join(", ");
        document.getElementById("length").textContent = movie.runtime;
        document.getElementById("rating").textContent = movie.imdb_rating;

        const bechdelElement = document.getElementById("bechdel");
        if(movie.bechdel_score === null || movie.bechdel_score === undefined) {
            bechdelElement.textContent = "N/A";
        } else {
            bechdelElement.textContent = movie.bechdel_score;
        }

        document.getElementById("description").textContent = movie.description;

        const posterUrl = `${API_BASE}/image/${movie.normalized_id}`;

        // Image
        document.getElementById("poster").src = posterUrl;
        const hero = document.getElementById("heroBanner");
        hero.style.backgroundImage = `url(${posterUrl})`;
        hero.style.backgroundSize = "cover";
        hero.style.backgroundPosition = "center";

        // directors
        const directorList = document.getElementById("director-list");
        directorList.innerHTML = "";

        for(const dir of movie.director) {
            const li = document.createElement("li");
            li.textContent = dir;
            directorList.appendChild(li);
        }

        // actors
        const actorsList = document.getElementById("actors-list");
        actorsList.innerHTML = "";

        for(const actor of movie.actors) {
            const li = document.createElement("li");
            li.textContent = actor;
            actorsList.appendChild(li);
        }
    } catch (err) {
        console.error(err);
    }
}

window.addEventListener("DOMContentLoaded", loadMoviePage);
