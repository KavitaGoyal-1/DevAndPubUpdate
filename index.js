const axios = require("axios");
const fs = require("fs");
const path = require("path");
const { Client } = require("pg");
require("dotenv").config();

//prod cred:
const strapiUrl = process.env.PROD_STRAPI_URL;
//stage cred:
// const strapiUrl = process.env.STAGE_STRAPI_URL;

const TWITCH_AUTH_URL = process.env.TWITCH_AUTH_URL;
// const CHUNK_SIZE = 2;
const CHECKPOINT_FILE = path.resolve(__dirname, "checkpointProd.json");
const UPDATED_GAMES_FILE = path.resolve(__dirname, "updatedGamesSeasions.json");
const CLIENT_ID = process.env.CLIENT_ID;
const CLIENT_SECRET = process.env.CLIENT_SECRET;

//production database cred
const dbClient = new Client({
  user: process.env.PROD_DB_USERNAME,
  host: process.env.PROD_DB_HOST,
  database: process.env.PROD_DB_NAME,
  password: process.env.PROD_DB_PASSWORD,
  port: process.env.PROD_DB_PORT,
});

//stage cred
// const dbClient = new Client({
//   user: process.env.DB_USERNAME,
//   host: process.env.DB_HOST,
//   database: process.env.DB_NAME,
//   password: process.env.DB_PASSWORD,
//   port: process.env.DB_PORT,
// });
let accessToken = null;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const fetchAccessToken = async () => {
  const { data } = await axios.post(TWITCH_AUTH_URL, null, {
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    params: {
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      grant_type: "client_credentials",
    },
  });
  accessToken = data.access_token;
};
console.log(accessToken, "accessToken");
const readFile = (filePath) =>
  fs.existsSync(filePath)
    ? JSON.parse(fs.readFileSync(filePath, "utf-8"))
    : null;

const writeFile = (filePath, data) =>
  fs.writeFileSync(filePath, JSON.stringify(data), "utf-8");

const loadCheckpoint = () => readFile(CHECKPOINT_FILE) || 0;

const saveCheckpoint = (id) => writeFile(CHECKPOINT_FILE, { id });

const logUpdatedGame = (gameId) => {
  const logs = readFile(UPDATED_GAMES_FILE) || [];
  logs.push(gameId);
  writeFile(UPDATED_GAMES_FILE, logs);
};
//old code
// const fetchGames = async (start, limit) => {
//   console.log(start, limit, "lollololol");
//   const result = await dbClient.query(
//     "SELECT * FROM games ORDER BY created_at ASC LIMIT $1 OFFSET $2",
//     [limit, start]
//   );
//   console.log(result.rows, "kkkkkkkkkkkkk");
//   return result.rows;
// };

//new code
// const fetchGames = async (startId, limit) => {
//   console.log(startId, limit, "fetching games from ID:", startId);
//   const result = await dbClient.query(
//     "SELECT * FROM games WHERE id >= $1 ORDER BY id ASC LIMIT $2",
//     [startId, limit]
//   );
//   console.log(result.rows.length, "games fetched");
//   return result.rows;
// };

// with raw query
const fetchGames = async (startId, limit) => {
  console.log(startId, limit, "fetching games from ID:", startId);
  const result = await dbClient.query(
    `SELECT 
      g.*,
      COALESCE(
        JSON_AGG(DISTINCT JSONB_BUILD_OBJECT('id', p.id, 'name', p.name)) 
        FILTER (WHERE p.id IS NOT NULL), '[]'
      ) AS publishers,
      COALESCE(
        JSON_AGG(DISTINCT JSONB_BUILD_OBJECT('id', d.id, 'name', d.name)) 
        FILTER (WHERE d.id IS NOT NULL), '[]'
      ) AS developers
    FROM games AS g
    LEFT JOIN games_publisher_links AS gp ON g.id = gp.game_id
    LEFT JOIN publishers AS p ON gp.publisher_id = p.id
    LEFT JOIN games_developer_links AS gd ON g.id = gd.game_id
    LEFT JOIN developers AS d ON gd.developer_id = d.id
    WHERE g.id >= $1
    GROUP BY g.id
    ORDER BY g.id ASC
    LIMIT $2`,
    [startId, limit]
  );
  return result.rows;
};

// for static id
// const fetchGames = async (gameId, limit) => {
//   console.log(gameId, limit, "fetching game by ID");
//   const result = await dbClient.query("SELECT * FROM games WHERE id = $1", [
//     gameId,
//   ]);

//   console.log(result.rows, "fetched game result");
//   return result.rows;
// };

const updateGame = async (gameId, updatedData) => {
  const headerFromApi = {
    "Client-ID": CLIENT_ID,
    Authorization: `Bearer ${accessToken}`,
  };
  const objData = await objectForUpdateGame(updatedData, headerFromApi);
  await updateGameDataWithNewFeilds(objData, gameId);
};

const processGames = async () => {
  let offset = 0;
  const CHUNK_SIZE = 2;
  let hasMoreGames = true;
  let start = loadCheckpoint();

  while (hasMoreGames) {
    const games = await fetchGames(start.id, CHUNK_SIZE);
    if (games.length === 0) {
      console.log("No more games to process. Exiting...");
      hasMoreGames = false;
      break;
    }

    // Step 1: Separate games based on the presence of `site_url` and `slug`
    const gamesWithSiteUrl = games.filter((game) => game.site_url);
    const gamesWithSlug = games.filter((game) => game.slug && !game.site_url);

    // Step 2: Collect site_urls and slugs to create two separate queries
    const siteUrls = gamesWithSiteUrl.map((game) => game.site_url);
    const slugs = gamesWithSlug.map((game) => game.slug);

    let updatedDataWithSiteUrl = [];
    let updatedDataWithSlug = [];

    // Step 3: Prepare and make API requests for both `site_url` and `slug`
    if (siteUrls.length > 0) {
      // const siteUrlQuery = `fields *,genres.name,game_modes.name,player_perspectives.name,game_engines.name,involved_companies.developer,involved_companies.publisher,involved_companies.company.name,keywords.name,platforms.name,release_dates.*,screenshots.url,themes.name,videos.video_id,videos.name,websites.type.type,websites.url,language_supports.language.name,game_localizations.*,similar_games.*,external_games.name,cover.url,artworks.url,age_ratings.*,franchises.name,collections.name,release_dates.platform.*,alternative_names.name,similar_games.genres.name,similar_games.game_modes.name,similar_games.player_perspectives.name,similar_games.game_engines.name,similar_games.involved_companies.developer,similar_games.involved_companies.publisher,similar_games.involved_companies.company.name,similar_games.keywords.name,similar_games.platforms.name,similar_games.release_dates.*,similar_games.screenshots.url,similar_games.themes.name,similar_games.videos.video_id,similar_games.videos.name,similar_games.websites.type.type,similar_games.websites.url,similar_games.language_supports.language.name,similar_games.game_localizations.*,similar_games.similar_games.*,similar_games.external_games.name,similar_games.cover.url,similar_games.artworks.url,similar_games.age_ratings.*,similar_games.franchises.name,similar_games.collections.name,similar_games.release_dates.platform.*,expansions.*,similar_games.alternative_names.name,expansions.genres.name,expansions.game_modes.name,expansions.player_perspectives.name,expansions.game_engines.name,expansions.involved_companies.developer,expansions.involved_companies.publisher,expansions.involved_companies.company.name,expansions.keywords.name,expansions.platforms.name,expansions.release_dates.*,expansions.screenshots.url,expansions.themes.name,expansions.videos.video_id,expansions.videos.name,expansions.websites.type.type,expansions.websites.url,expansions.language_supports.language.name,expansions.game_localizations.*,expansions.similar_games.*,expansions.external_games.name,expansions.cover.url,expansions.artworks.url,expansions.age_ratings.*,expansions.franchises.name,expansions.collections.name,expansions.release_dates.platform.*,expansions.expansions.*,expansions.alternative_names.name; site_url; where url = (${siteUrls
      //   .map((url) => `"${url}"`)
      //   .join(",")}); limit ${siteUrls.length};`;
      const siteUrlQuery = `fields *,genres.name,game_modes.name,player_perspectives.name,game_engines.name,involved_companies.developer,involved_companies.publisher,involved_companies.company.name,keywords.name,platforms.name,release_dates.*,screenshots.url,themes.name,videos.video_id,videos.name,websites.type.type,websites.url,language_supports.language.name,game_localizations.*,similar_games.*,external_games.name,cover.url,artworks.url,age_ratings.*,franchises.name,collections.name,release_dates.platform.*,alternative_names.name; where url = (${siteUrls
        .map((url) => `"${url}"`)
        .join(",")}); limit ${siteUrls.length};`;

      updatedDataWithSiteUrl = await fetchFromIGDB(siteUrlQuery);
      // console.log(
      //   updatedDataWithSiteUrl,
      //   "Updated Data for games with site_url"
      // );
    }

    if (slugs.length > 0) {
      // const slugQuery = `fields *,genres.name,game_modes.name,player_perspectives.name,game_engines.name,involved_companies.developer,involved_companies.publisher,involved_companies.company.name,keywords.name,platforms.name,release_dates.*,screenshots.url,themes.name,videos.video_id,videos.name,websites.type.type,websites.url,language_supports.language.name,game_localizations.*,similar_games.*,external_games.name,cover.url,artworks.url,age_ratings.*,franchises.name,collections.name,release_dates.platform.*,alternative_names.name,similar_games.genres.name,similar_games.game_modes.name,similar_games.player_perspectives.name,similar_games.game_engines.name,similar_games.involved_companies.developer,similar_games.involved_companies.publisher,similar_games.involved_companies.company.name,similar_games.keywords.name,similar_games.platforms.name,similar_games.release_dates.*,similar_games.screenshots.url,similar_games.themes.name,similar_games.videos.video_id,similar_games.videos.name,similar_games.websites.type.type,similar_games.websites.url,similar_games.language_supports.language.name,similar_games.game_localizations.*,similar_games.similar_games.*,similar_games.external_games.name,similar_games.cover.url,similar_games.artworks.url,similar_games.age_ratings.*,similar_games.franchises.name,similar_games.collections.name,similar_games.release_dates.platform.*,expansions.*,similar_games.alternative_names.name,expansions.genres.name,expansions.game_modes.name,expansions.player_perspectives.name,expansions.game_engines.name,expansions.involved_companies.developer,expansions.involved_companies.publisher,expansions.involved_companies.company.name,expansions.keywords.name,expansions.platforms.name,expansions.release_dates.*,expansions.screenshots.url,expansions.themes.name,expansions.videos.video_id,expansions.videos.name,expansions.websites.type.type,expansions.websites.url,expansions.language_supports.language.name,expansions.game_localizations.*,expansions.similar_games.*,expansions.external_games.name,expansions.cover.url,expansions.artworks.url,expansions.age_ratings.*,expansions.franchises.name,expansions.collections.name,expansions.release_dates.platform.*,expansions.expansions.*,expansions.alternative_names.name; slug; where slug = (${slugs
      //   .map((slug) => `"${slug}"`)
      //   .join(",")}); limit ${slugs.length};`;
      const slugQuery = `fields *,genres.name,game_modes.name,player_perspectives.name,game_engines.name,involved_companies.developer,involved_companies.publisher,involved_companies.company.name,keywords.name,platforms.name,release_dates.*,screenshots.url,themes.name,videos.video_id,videos.name,websites.type.type,websites.url,language_supports.language.name,game_localizations.*,similar_games.*,external_games.name,cover.url,artworks.url,age_ratings.*,franchises.name,collections.name,release_dates.platform.*,alternative_names.name; where slug = (${slugs
        .map((slug) => `"${slug}"`)
        .join(",")}); limit ${slugs.length};`;

      updatedDataWithSlug = await fetchFromIGDB(slugQuery);
      // console.log(updatedDataWithSlug, "Updated Data for games with slug");
    }

    // Step 4: Merge and update games with the data from both queries
    for (let i = 0; i < games.length; i++) {
      const game = games[i];
      let updatedData;

      // Step 5: Check if data from `site_url` query is available
      if (game.site_url) {
        updatedData = updatedDataWithSiteUrl.find(
          (data) => data.url === game.site_url
        );
      }

      if (!updatedData && game.slug) {
        updatedData = updatedDataWithSlug.find(
          (data) => data.slug === game.slug
        );
      }

      // console.log(
      //   updatedData,
      //   `updatedData for game ID: ${game.id}`,
      //   `Script ending succesfully`
      // );

      if (updatedData) {
        await updateGame(game.id, updatedData);
        logUpdatedGame(game.id);
      }
    }

    const lastProcessedGame = games[games.length - 1];
    saveCheckpoint(lastProcessedGame.id);
    start.id = lastProcessedGame.id + 1;

    // Add a delay to avoid rate-limiting issues
    offset += CHUNK_SIZE;
    await delay(1000);
  }
};

// const processGames = async () => {
//   const staticGameIds = [24439];
//   const CHUNK_SIZE = 1;
//   let offset = 0;

//   while (offset < staticGameIds.length) {
//     const currentChunkIds = staticGameIds.slice(offset, offset + CHUNK_SIZE);

//     // Fix: Pass the first ID from the chunk, not the array
//     const games = await fetchGames(currentChunkIds[0], CHUNK_SIZE);

//     if (games.length === 0) {
//       console.log("No games found for current chunk. Exiting...");
//       break;
//     }

//     const gamesWithSiteUrl = games.filter((g) => g.site_url);
//     const gamesWithSlug = games.filter((g) => g.slug && !g.site_url);

//     const siteUrls = gamesWithSiteUrl.map((g) => g.site_url);
//     const slugs = gamesWithSlug.map((g) => g.slug);

//     let updatedDataWithSiteUrl = [];
//     let updatedDataWithSlug = [];

//     if (siteUrls.length > 0) {
//       const siteUrlQuery = `fields *,genres.name,game_modes.name,player_perspectives.name,game_engines.name,involved_companies.developer,involved_companies.publisher,involved_companies.company.name,keywords.name,platforms.name,release_dates.*,screenshots.url,themes.name,videos.video_id,videos.name,websites.type.type,websites.url,language_supports.language.name,game_localizations.*,similar_games.*,external_games.name,cover.url,artworks.url,age_ratings.*,franchises.name,collections.name,release_dates.platform.*,alternative_names.name; where url = (${siteUrls
//         .map((url) => `"${url}"`)
//         .join(",")}); limit ${siteUrls.length};`;
//       updatedDataWithSiteUrl = await fetchFromIGDB(siteUrlQuery);
//     }

//     if (slugs.length > 0) {
//       const slugQuery = `fields *,genres.name,game_modes.name,player_perspectives.name,game_engines.name,involved_companies.developer,involved_companies.publisher,involved_companies.company.name,keywords.name,platforms.name,release_dates.*,screenshots.url,themes.name,videos.video_id,videos.name,websites.type.type,websites.url,language_supports.language.name,game_localizations.*,similar_games.*,external_games.name,cover.url,artworks.url,age_ratings.*,franchises.name,collections.name,release_dates.platform.*,alternative_names.name; where slug = (${slugs
//         .map((slug) => `"${slug}"`)
//         .join(",")}); limit ${slugs.length};`;
//       updatedDataWithSlug = await fetchFromIGDB(slugQuery);
//     }

//     for (let game of games) {
//       let updatedData;

//       if (game.site_url) {
//         updatedData = updatedDataWithSiteUrl.find(
//           (data) => data.url === game.site_url
//         );
//       }

//       if (!updatedData && game.slug) {
//         updatedData = updatedDataWithSlug.find(
//           (data) => data.slug === game.slug
//         );
//       }

//       if (updatedData) {
//         await updateGame(game.id, updatedData);
//         logUpdatedGame(game.id);
//       }
//     }

//     offset += CHUNK_SIZE;
//     await delay(1000);
//   }

//   console.log("✅ All static games processed successfully.");
// };

const fetchFromIGDB = async (query) => {
  const response = await fetch("https://api.igdb.com/v4/games", {
    method: "POST",
    headers: {
      "Client-ID": CLIENT_ID,
      Authorization: `Bearer ${accessToken}`,
    },
    body: query,
  });
  const data = await response.json();
  return data;
};

const startProcess = async () => {
  try {
    await dbClient.connect();
    console.log("Database connected successfully!");
    await fetchAccessToken();
    if (accessToken) {
      await processGames();
    }
  } catch (err) {
    console.error("Error connecting to the database:", err);
  }
};

const objectForUpdateGame = async (parsedData, headerFromApi) => {
  try {
    const gameInvolvedCompanies = await handleInvolvedCompanies(parsedData);
    console.log(gameInvolvedCompanies, "gameInvolverdCompanies");
    const gameData = {
      involved_companies:
        (gameInvolvedCompanies &&
          gameInvolvedCompanies?.involvedCompaniesArray) ||
        [],
      publisher:
        (gameInvolvedCompanies && gameInvolvedCompanies?.publishersArray) || [],
      developer:
        gameInvolvedCompanies &&
        gameInvolvedCompanies?.developersArray &&
        gameInvolvedCompanies?.developersArray.length > 0
          ? gameInvolvedCompanies?.developersArray
          : [],
    };
    return gameData;
  } catch (error) {
    console.error(`Failed to parse file`, error);
  }
};

const fetchWithRetry = async (
  url,
  data,
  headers,
  retries = 5,
  retryCount = 1
) => {
  try {
    return await axios.post(url, data, { headers });
  } catch (error) {
    if (error.response && error.response.status === 429 && retries > 0) {
      const retryAfter = 2 ** retryCount * 2000;
      console.log(`Retrying request in ${retryAfter} ms...`);
      await delay(retryAfter);
      return fetchWithRetry(url, data, headers, retries - 1, retryCount + 1);
    }
    throw error;
  }
};

const updateGameDataWithNewFeilds = async (dataObj, gameId) => {
  try {
    const updateData = {
      data: {
        involved_companies: dataObj.involved_companies || [],
        publisher: dataObj.publisher || [],
        developer: dataObj.developer || [],
      },
    };
    // return console.log(updateData, "updateDataupdateData");
    const response = await axios.put(
      `${strapiUrl}/api/games/${gameId}`,
      updateData
    );
    if (response.status === 200) {
      console.log(`Updated game data ID ${gameId}`);
    } else {
      console.error(`Failed to update game data ID ${gameId}`);
    }
  } catch (error) {
    console.error(`Error updating game data: ${error}`);
  }
};

//Handle involved companies
const handleInvolvedCompanies = async (parsedData, headerFromApi) => {
  console.log(parsedData?.involved_companies, "involvedcompanies");
  let developersArray = [];
  let publishersArray = [];

  if (!Array.isArray(parsedData.involved_companies)) {
    parsedData.involved_companies = [];
  }

  if (parsedData.involved_companies.length > 0) {
    for (const item of parsedData.involved_companies) {
      if (item.publisher && item.company) {
        // No strict === true check
        const publisherId = await getOrCreatePublishers(
          item.company.name,
          headerFromApi
        );
        if (publisherId) {
          publishersArray.push(publisherId);
        }
      }

      if (item.developer && item.company) {
        const developerId = await getOrCreateDevelopers(
          item.company.name,
          headerFromApi
        );
        if (developerId) {
          developersArray.push(developerId);
        }
      }
    }
    return { developersArray, publishersArray };
  } else {
    console.warn("No involved companies found.");
    return { developersArray, publishersArray };
  }
};

const getOrCreatePublishers = async (publisherName, headerFromApi) => {
  try {
    const response = await axios.get(`${strapiUrl}/api/publishers`, {
      headers: headerFromApi,
      params: {
        "filters[Name][$eq]": publisherName,
      },
    });
    console.log(response.data.data, "responsnenenenen");
    const publishers = response.data.data;
    if (publishers.length > 0) {
      return publishers[0].id;
    }

    const createResponse = await axios.post(
      `${strapiUrl}/api/publishers`,
      {
        data: {
          Name: publisherName,
          slug: publisherName.toLowerCase().replace(/ /g, "-"),
        },
      },
      { headers: headerFromApi }
    );
    return createResponse.data.data?.id || null;
  } catch (error) {
    console.error(
      "Error fetching or creating Publishers:",
      error.response ? error.response.data : error.message
    );
    return null;
  }
};

const getOrCreateDevelopers = async (developerName, headerFromApi) => {
  try {
    const response = await axios.get(`${strapiUrl}/api/developers`, {
      headers: headerFromApi,
      params: {
        "filters[Name][$eq]": developerName,
      },
    });
    const developers = response.data.data;
    if (developers.length > 0) {
      return developers[0].id;
    }
    const createResponse = await axios.post(
      `${strapiUrl}/api/developers`,
      {
        data: {
          Name: developerName,
          slug: developerName.toLowerCase().replace(/ /g, "-"),
        },
      },
      { headers: headerFromApi }
    );
    return createResponse.data.data?.id || null;
  } catch (error) {
    console.error(
      "Error fetching or creating Developers:",
      error.response ? error.response.data : error.message
    );
    return null;
  }
};

startProcess();
