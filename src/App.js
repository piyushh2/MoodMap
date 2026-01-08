import { useState, useRef, useEffect } from "react";
import { GoogleMap, LoadScript, Marker } from "@react-google-maps/api";

import "./App.css";
import "./Style.css";

function getDistance(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return (R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2);
}
function getPhotoUrl(photo, maxWidth = 400) {
  if (!photo) return null;
  return photo.getUrl({ maxWidth });
}

function getTodayOpenStatus(placeId, placeDetails) {
  const details = placeDetails[placeId];
  if (!details || !details.opening_hours) return "Hours unavailable";

  const { open_now, weekday_text } = details.opening_hours;

  if (!weekday_text || weekday_text.length !== 7) {
    return open_now ? "Open now" : "Closed now";
  }

  const jsDay = new Date().getDay();
  const googleDayIndex = (jsDay + 6) % 7;

  const todayText = weekday_text[googleDayIndex];

  if (!open_now) {
    return "Closed now";
  }

  const parts = todayText.split("–");
  if (parts.length < 2) return "Open now";

  const closingTime = parts[1].trim();
  return `Open until ${closingTime}`;
}

function summarizeText(text, maxLength = 120) {
  if (!text) return "";
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength).trim() + "…";
}

const defaultLocations = [
  { lat: 28.6139, lng: 77.2090 }, // Delhi
  { lat: 19.0760, lng: 72.8777 }, // Mumbai
  { lat: 12.9716, lng: 77.5946 }, // Bangalore
  { lat: 13.0827, lng: 80.2707 }, // Chennai
  { lat: 22.5726, lng: 88.3639 }, // Kolkata
];

const randomCenter = defaultLocations[Math.floor(Math.random() * defaultLocations.length)];


function App() {
  const markerIcons = {
    user: {
      url: "http://maps.google.com/mapfiles/ms/icons/red-dot.png",
    },
    selected: {
      url: "http://maps.google.com/mapfiles/ms/icons/green-dot.png",
    },
    hovered: {
      url: "http://maps.google.com/mapfiles/ms/icons/blue-dot.png",
    },
    default: {
      url: "http://maps.google.com/mapfiles/ms/icons/red-dot.png",
    },
  };

  const mapRef = useRef(null);
  const cardRefs = useRef({});

  const [allPlaces, setAllPlaces] = useState([]);
  const [userLocation, setUserLocation] = useState(null);
  const [type, setType] = useState();
  const [radiusKm, setRadiusKm] = useState();
  const [budget, setBudget] = useState();
  const [rating, setRating] = useState();
  const [sortBy, setSortBy] = useState();
  const [places, setPlaces] = useState([]);
  const [error, setError] = useState("");
  const [openNow, setOpenNow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [selectedPlaceId, setSelectedPlaceId] = useState(null);
  const [placesLoading, setPlacesLoading] = useState(false);
  const [hoveredPlaceId, setHoveredPlaceId] = useState(null);
  const [placeDetails, setPlaceDetails] = useState({});
  const [detailsLoadingId, setDetailsLoadingId] = useState(null);
  const [mapCenter, setMapCenter] = useState(randomCenter);

  const isFormValid = userLocation && type && radiusKm && budget && rating && sortBy;

  const getUserLocation = () => {
    setError("");

    if (!navigator.geolocation) {
      setError("Geolocation is not supported by your browser");
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const userLoc = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        };
        setUserLocation(userLoc);
        setMapCenter(userLoc);
        setLoading(false);
      },
      (err) => {
        console.error(err);
        setError("Location access denied. Please allow location access.");
      }
    );
  };

  const findPlaces = () => {
    if (!mapRef.current || !userLocation) return;
    setPlacesLoading(true);

    const service = new window.google.maps.places.PlacesService(
      mapRef.current
    );
    const request = {
      location: userLocation,
      rankBy: window.google.maps.places.RankBy.DISTANCE,
      keyword:
        type === "tourist_attraction"
          ? "tourist attraction OR monument OR museum OR historical place"
          : type === "shopping_mall"
            ? "shopping mall OR shopping center"
            : type,
      openNow: openNow,
    };

    service.nearbySearch(request, (results, status) => {
      if (status === "ZERO_RESULTS") {
        setPlaces([]);
        setSearched(true);
        setPlacesLoading(false);
        return;
      }
      if (status !== "OK") {
        setError("Failed to fetch places. Please try again.");
        setPlacesLoading(false);
        return;
      }

      let processed = results.map((place, index) => {
        const distance = getDistance(
          userLocation.lat,
          userLocation.lng,
          place.geometry.location.lat(),
          place.geometry.location.lng()
        );
        const rating = place.rating || 0;
        const popularity = place.user_ratings_total || 0;
        const distanceScore = Math.max(0, 1 - distance / radiusKm);
        const ratingScore = rating / 5;
        const popularityScore = Math.min(popularity / 1000, 1);
        const relevanceScore = distanceScore * 0.4 + ratingScore * 0.4 + popularityScore * 0.2;
        return { ...place, id: place.place_id || index, distance, relevanceScore };
      });

      processed = processed.filter((place) => {
        const price = place.price_level;
        if (price === undefined) return true;
        if (budget === 500) return price <= 1;
        if (budget === 1000) return price <= 2;
        if (budget === 1500) return price <= 3;
        if (budget === 2000) return price <= 4;
        return true;
      });

      processed = processed.filter((place) => {
        const placeRating = place.rating || 0;
        if (!rating) return true;
        return placeRating >= rating;
      });
      const detailsService = new window.google.maps.places.PlacesService(
        mapRef.current
      );

      const detailsMap = {};

      processed.forEach((place) => {
        detailsService.getDetails(
          {
            placeId: place.place_id,
          },
          (details, status) => {
            if (status === "OK") {
              detailsMap[place.id] = details;
              setPlaceDetails((prev) => ({ ...prev, ...detailsMap }));
            }
          }
        );
      });
      setAllPlaces(processed);
      setSearched(true);
      setPlacesLoading(false);
    });
  };
  const fetchPlaceDetails = (placeId) => {
    if (placeDetails[placeId]?.formatted_address) return;

    if (!mapRef.current) return;

    setDetailsLoadingId(placeId);

    const service = new window.google.maps.places.PlacesService(mapRef.current);

    service.getDetails(
      {
        placeId,
        fields: [
          "opening_hours",
          "formatted_phone_number",
          "website",
          "url",
          "photos",
          "reviews",
          "editorial_summary",
          "formatted_address",
        ],

      },
      (details, status) => {
        setDetailsLoadingId(null);

        if (status !== "OK") return;

        setPlaceDetails((prev) => ({
          ...prev,
          [placeId]: details,
        }));
      }
    );
  };

  useEffect(() => {
    if (!searched) return;

    let filtered = [...allPlaces];

    filtered = filtered.filter(
      (place) => place.distance <= radiusKm
    );

    filtered = filtered.filter((place) => {
      const price = place.price_level;
      if (price === undefined) return true;

      if (budget === 500) return price <= 1;
      if (budget === 1000) return price <= 2;
      if (budget === 1500) return price <= 3;
      if (budget === 2000) return price <= 4;

      return true;
    });

    filtered = filtered.filter(
      (place) => (place.rating || 0) >= rating
    );

    if (sortBy === "relevance") {
      filtered.sort((a, b) => b.relevanceScore - a.relevanceScore);
    }
    if (sortBy === "distance_asc") {
      filtered.sort((a, b) => a.distance - b.distance);
    }
    if (sortBy === "rating_desc") {
      filtered.sort((a, b) => (b.rating || 0) - (a.rating || 0));
    }
    if (sortBy === "cost_desc") {
      filtered.sort((a, b) => (b.price_level ?? -1) - (a.price_level ?? -1));
    }

    setPlaces(filtered);
  }, [allPlaces, radiusKm, budget, rating, sortBy, searched]);

  return (
    <div className="app-layout">
      <div className="sidebar">
        <h1 className="brand-title">MoodMap</h1>
        <p className="brand-tagline">
          Find your next favorite place.
        </p>

        {error && <p style={{ color: "red" }}>{error}</p>}

        <div className="controls">

          {!userLocation && (
            <button
              className="search-btn"
              onClick={() => {
                setLoading(true);
                getUserLocation();
              }}
            >
              {loading ? "Fetching location..." : "Enable Location"}
            </button>
          )}

          <h3 className="section-title">🔎 Search Filters</h3>

          <select onChange={(e) => setType(e.target.value)}>
            <option value="" className="required-label">Select a category *</option>
            <option value="bakery">Bakery</option>
            <option value="cafe">Cafe</option>
            <option value="gym">Gym</option>
            <option value="library">Library</option>
            <option value="movie_theater">Movie Theater</option>
            <option value="restaurant">Restaurant</option>
            <option value="shopping_mall">Shopping Mall</option>
            <option value="tourist_attraction">Tourist Attraction</option>
            <option value="zoo">Zoo</option>
          </select>

          <select onChange={(e) => setRadiusKm(Number(e.target.value))}>
            <option value={""} className="required-label">Distance *</option>
            <option value={1}>Within 1km</option>
            <option value={3}>Within 3km</option>
            <option value={5}>Within 5km</option>
            <option value={10}>Within 10km</option>
            <option value={15}>Within 15km</option>
            <option value={25}>Within 25km</option>
          </select>

          <select onChange={(e) => setBudget(Number(e.target.value))}>
            <option value={""} className="required-label">Budget *</option>
            <option value={500}>₹0 - ₹500</option>
            <option value={1000}>₹500 - ₹1000</option>
            <option value={1500}>₹1000 - ₹1500</option>
            <option value={2000}>₹1500 - ₹2000</option>
            <option value={2500}>₹2000+</option>
          </select>

          <select onChange={(e) => setRating(Number(e.target.value))}>
            <option value={""} className="required-label">Rating *</option>
            <option value={3}>3+</option>
            <option value={3.5}>3.5+</option>
            <option value={4}>4+</option>
            <option value={4.5}>4.5+</option>
          </select>

          <label className="checkbox">
            <input
              type="checkbox"
              checked={openNow}
              onChange={(e) => setOpenNow(e.target.checked)}
            />
            <span>Open Now</span>
          </label>


          <select onChange={(e) => setSortBy(e.target.value)}>
            <option value="" className="required-label">Sort Results By *</option>
            <option value="relevance">Relevance</option>
            <option value="distance_asc">Distance (Near → Far)</option>
            <option value="rating_desc">Rating (High → Low)</option>
            <option value="cost_desc">Cost (High → Low)</option>
          </select>

          <button
            className="search-btn"
            onClick={findPlaces}
            disabled={!isFormValid}
          >
            Find Places
          </button>

        </div>
      </div>
      <div className="map-section">
        {
          <LoadScript
            googleMapsApiKey={process.env.REACT_APP_GOOGLE_MAPS_API_KEY}
            libraries={["places"]}
          >
            <div className={`map-wrapper ${searched ? "map-shrink" : ""}`}>
              {placesLoading && (
                <div className="map-loading">
                  🔍 Finding the best places near you...
                </div>
              )}
              <GoogleMap
                mapContainerStyle={{ width: "100%", height: "100%" }}
                center={mapCenter}
                zoom={15}
                onLoad={(map) => (mapRef.current = map)}
              >
                {userLocation && (
                  <Marker
                    position={userLocation}
                    icon={markerIcons.user}
                    title="Your location"
                    label={{
                      color: "Black",
                      fontWeight: "bold",
                    }}
                  />
                )}

                {places.map((place, index) => (
                  <Marker
                    key={place.id}
                    position={{
                      lat: place.geometry.location.lat(),
                      lng: place.geometry.location.lng(),
                    }}
                    icon={
                      selectedPlaceId === place.id
                        ? markerIcons.selected
                        : hoveredPlaceId === place.id
                          ? markerIcons.hovered
                          : markerIcons.default
                    }
                    onClick={() => {
                      setSelectedPlaceId(place.id);
                      cardRefs.current[place.id]?.scrollIntoView({
                        behavior: "smooth",
                        block: "center",
                      });
                    }}
                    onMouseOver={() => setHoveredPlaceId(place.id)}
                    onMouseOut={() => setHoveredPlaceId(null)}
                  />
                ))}
              </GoogleMap>
            </div>
          </LoadScript>

        }

        <div className="results">
          {searched && !placesLoading && places.length === 0 && (
            <div className="empty-state">
              😕 <strong>No places found</strong>
              <p>
                Try reducing filters.
              </p>
            </div>
          )}
          {places.map((place) => (
            <div
              key={place.id}
              ref={(el) => (cardRefs.current[place.id] = el)}
              className={`card ${selectedPlaceId === place.id ? "card-active" : ""
                }`}
              onClick={() => {
                setSelectedPlaceId(place.id);
                // setPlaceDetails((prev) => ({ [place.id]: prev[place.id] }));
                setPlaceDetails((prev) => ({ ...prev, [place.id]: prev[place.id] }));
                fetchPlaceDetails(place.id);
                setMapCenter({
                  lat: place.geometry.location.lat(),
                  lng: place.geometry.location.lng(),
                });
              }}
              onMouseEnter={() => setHoveredPlaceId(place.id)}
              onMouseLeave={() => setHoveredPlaceId(null)}
            >
              <h3>{place.name}</h3>
              <p>⭐ Rating: {place.rating || "N/A"}</p>
              <p>📏 {place.distance} km away</p>
              <p>
                🕒{" "}
                {detailsLoadingId === place.id && (
                  <p style={{ fontSize: "13px", color: "#6366f1", fontWeight: 600 }}>
                    Loading details…
                  </p>
                )}

                {detailsLoadingId === place.id
                  ? "Fetching hours..."
                  : getTodayOpenStatus(place.id, placeDetails)}
              </p>
              {placeDetails[place.id]?.photos?.length > 0 && (
                <div className="photo-strip">
                  {placeDetails[place.id].photos.slice(0, 4).map((photo, i) => (
                    <img
                      key={i}
                      src={getPhotoUrl(photo)}
                      alt="Place"
                    />
                  ))}
                </div>
              )}

              {placeDetails[place.id]?.formatted_address && (
                <p>
                  <strong>📍 Address:</strong> {placeDetails[place.id].formatted_address}
                </p>
              )}

              {placeDetails[place.id]?.formatted_phone_number && (
                <p><strong>📞 Phone:</strong> {placeDetails[place.id].formatted_phone_number}</p>
              )}


              {placeDetails[place.id]?.website && (
                <p>
                  <strong>🌐 Website:</strong>{" "}
                  <a
                    href={placeDetails[place.id].website}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Visit
                  </a>
                </p>
              )}
              <div className="card-actions">
                <a
                  href={`https://www.google.com/maps/dir/?api=1&destination=${place.geometry.location.lat()},${place.geometry.location.lng()}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Get Directions
                </a>


              </div>
              {placeDetails[place.id]?.reviews?.length > 0 && (
                <div className="reviews">
                  <strong>💬 Reviews</strong>
                  {placeDetails[place.id].reviews.slice(0, 2).map((review, i) => (
                    <div key={i} className="review">
                      <p>⭐ {review.rating} — {review.author_name}</p>
                      <p>{summarizeText(review.text, 120)}</p>
                    </div>
                  ))}
                </div>
              )}

            </div>
          ))
          }

        </div>
      </div>
    </div>
  );
}

export default App;
