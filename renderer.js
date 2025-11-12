/*
* El Controlador de la UI (Proceso de Renderizado)
* Actualizado con lógica para EDITAR secuencias de viaje.
*/

// --- Variables Globales ---
let currentDirectory = null;
let isAddStopMode = false;
const stopsLayer = L.layerGroup();
const shapesLayer = L.layerGroup();
// Almacén de datos local. Es VITAL que esté sincronizado.
let gtfsData = { stops: [], shapes: [], routes: [] };

// --- Inicialización del Mapa ---
const map = L.map('map').setView([-36.606, -72.102], 13);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(map);
stopsLayer.addTo(map);
shapesLayer.addTo(map);

// --- Referencias a Elementos del DOM ---
const btnOpenDir = document.getElementById('btnOpenDir');
const btnToggleAddStop = document.getElementById('btnToggleAddStop');
const btnReload = document.getElementById('btnReload');
const statusBar = document.getElementById('status-bar');
const routeListContainer = document.getElementById('route-list');

// --- Lógica de la UI (Carga de Datos) ---

btnOpenDir.addEventListener('click', async () => {
    statusBar.innerText = "Cargando...";
    const result = await window.electronAPI.openDirectory(); 
    
    if (result && result.error) {
        handleError(result.error);
    } else if (result && result.path) {
        currentDirectory = result.path;
        statusBar.innerText = `Directorio cargado: ${currentDirectory}`;
        
        gtfsData.stops = result.data.stops;
        gtfsData.shapes = result.data.shapes;
        gtfsData.routes = result.data.routes || []; 

        drawMapData(gtfsData.stops, gtfsData.shapes);
        drawRouteList(gtfsData.routes);
    } else {
        statusBar.innerText = "Operación cancelada.";
    }
});

btnReload.addEventListener('click', async () => {
    if (!currentDirectory) {
        alert("Primero debe abrir un directorio.");
        return;
    }
    statusBar.innerText = "Recargando datos desde el disco...";
    // Volver a llamar a openDirectory es la forma más simple de recargar
    const result = await window.electronAPI.openDirectory(); 
    if (result && result.path) {
        gtfsData.stops = result.data.stops;
        gtfsData.shapes = result.data.shapes;
        gtfsData.routes = result.data.routes || [];

        drawMapData(gtfsData.stops, gtfsData.shapes);
        drawRouteList(gtfsData.routes); // Esto limpiará la barra lateral
        statusBar.innerText = "Datos recargados.";
    } else if (result && result.error) {
        handleError(result.error);
    }
});

// --- Lógica de la UI (Edición de Paraderos en Mapa) ---

btnToggleAddStop.addEventListener('click', () => {
    isAddStopMode = !isAddStopMode;
    if (isAddStopMode) {
        btnToggleAddStop.classList.add('active');
        statusBar.innerText = "Modo 'Añadir Paradero': Haga clic en el mapa para colocar un nuevo paradero.";
        map.getContainer().style.cursor = 'crosshair';
    } else {
        btnToggleAddStop.classList.remove('active');
        statusBar.innerText = "Modo 'Ver'.";
        map.getContainer().style.cursor = '';
    }
});

map.on('click', async (e) => {
    if (!isAddStopMode) return;
    const lat = e.latlng.lat;
    const lon = e.latlng.lng;
    
    const name = prompt("Ingrese el nombre para el nuevo paradero:");
    if (!name) return; 
    
    const id = `P-${Date.now()}`;
    statusBar.innerText = `Añadiendo paradero ${id}...`;
    
    const result = await window.electronAPI.addStop({ id, name, lat, lon });
    
    if (result.success) {
        statusBar.innerText = `Éxito: Paradero '${name}' añadido.`;
        gtfsData.stops.push(result.newStop); // Sincronizar estado local
        drawStopMarker(result.newStop);
        btnToggleAddStop.click(); 
    } else {
        handleError(result.error);
    }
});

map.on('popupopen', (e) => {
    const popupNode = e.popup.getElement();
    const deleteButton = popupNode.querySelector('.btn-delete-stop');
    if (deleteButton) {
        deleteButton.addEventListener('click', async () => {
            const stopId = deleteButton.dataset.stopId;
            
            if (confirm(`¿Seguro que quiere borrar el paradero ${stopId}? \n¡¡ESTO LO BORRARÁ DE TODAS LAS SECUENCIAS DE VIAJE (STOP_TIMES)!!`)) {
                statusBar.innerText = `Borrando ${stopId}...`;
                
                const result = await window.electronAPI.removeStop(stopId);
                
                if (result.success) {
                    statusBar.innerText = `Éxito: ${stopId} borrado. ${result.removedFromStopTimes} referencias eliminadas.`;
                    // Sincronizar estado local
                    gtfsData.stops = gtfsData.stops.filter(s => s.stop_id !== stopId);
                    stopsLayer.removeLayer(e.popup._source);
                } else {
                    handleError(result.error);
                }
            }
        });
    }
});

// --- LÓGICA DE LA BARRA LATERAL (Rutas, Viajes y Secuencias) ---

routeListContainer.addEventListener('click', async (event) => {
    const target = event.target;

    // 1. Clic en una RUTA (para expandir/colapsar viajes)
    const routeItem = target.closest('.route-item');
    if (routeItem && !target.closest('.trip-list')) { // Evita que el clic en un hijo propague
        const existingTripsList = routeItem.querySelector('.trip-list');
        if (existingTripsList) {
            existingTripsList.remove();
        } else {
            const routeId = routeItem.dataset.routeId;
            await showTripsForRoute(routeId, routeItem);
        }
        return;
    }

    // 2. Clic en un VIAJE (para expandir/colapsar secuencia)
    const tripItem = target.closest('.trip-item');
    if (tripItem && !target.closest('.sequence-list')) {
        const existingSequenceList = tripItem.querySelector('.sequence-list');
        if (existingSequenceList) {
            existingSequenceList.remove();
        } else {
            const tripId = tripItem.dataset.tripId;
            await showSequenceForTrip(tripId, tripItem);
        }
        return;
    }

    // --- NUEVA LÓGICA DE EDICIÓN DE SECUENCIA ---

    // 3. Clic en [X] (Borrar parada de secuencia)
    const removeBtn = target.closest('.btn-remove-from-seq');
    if (removeBtn) {
        const tripId = removeBtn.dataset.tripId;
        const stopSequence = parseInt(removeBtn.dataset.sequence, 10);
        
        if (confirm(`¿Borrar parada (secuencia ${stopSequence}) del viaje ${tripId}?`)) {
            statusBar.innerText = `Borrando parada ${stopSequence} de ${tripId}...`;
            const result = await window.electronAPI.removeStopFromSequence({ tripId, stopSequence });

            if (result.success) {
                statusBar.innerText = `Parada ${stopSequence} borrada. Actualizando...`;
                // Recargar la lista de secuencias para ese viaje
                const tripItemElement = target.closest('.trip-item');
                await refreshSequenceList(tripItemElement);
            } else {
                handleError(result.error);
            }
        }
        return;
    }

    // 4. Clic en [+] (Añadir parada a secuencia)
    const addBtn = target.closest('.btn-add-to-seq');
    if (addBtn) {
        const tripId = addBtn.dataset.tripId;
        const targetSequence = parseInt(addBtn.dataset.sequence, 10);
        
        const stopId = prompt(`Añadir a ${tripId} en posición ${targetSequence}.\nIngrese el ID exacto del paradero (ej: P-123):`);
        
        if (!stopId) return; // Cancelado
        
        // Validar que el paradero existe
        if (!gtfsData.stops.some(s => s.stop_id === stopId)) {
            alert(`Error: El paradero con ID "${stopId}" no existe en stops.json.`);
            return;
        }

        statusBar.innerText = `Añadiendo ${stopId} a ${tripId}...`;
        const result = await window.electronAPI.addStopToSequence({ tripId, stopId, targetSequence });

        if (result.success) {
            statusBar.innerText = `Parada ${stopId} añadida. Actualizando...`;
            // Recargar la lista de secuencias
            const tripItemElement = target.closest('.trip-item');
            await refreshSequenceList(tripItemElement);
        } else {
            handleError(result.error);
        }
        return;
    }
});


// --- Funciones de Ayuda (Generación de UI) ---

/**
 * Recarga la lista de secuencias para un elemento de viaje
 */
async function refreshSequenceList(tripItemElement) {
    if (!tripItemElement) return;
    const tripId = tripItemElement.dataset.tripId;
    
    // Borra la lista de secuencia antigua
    const oldList = tripItemElement.querySelector('.sequence-list');
    if (oldList) oldList.remove();
    
    // Vuelve a llamar a la función que la dibuja
    await showSequenceForTrip(tripId, tripItemElement);
}

/**
 * Llama al 'main' y muestra los viajes para una ruta
 */
async function showTripsForRoute(routeId, routeItemElement) {
    statusBar.innerText = `Cargando viajes para ${routeId}...`;
    try {
        const trips = await window.electronAPI.getTripsForRoute(routeId);
        statusBar.innerText = "Viajes cargados.";

        if (trips.length === 0) {
            routeItemElement.innerHTML += `<div class="trip-list trip-list-empty">No hay viajes para esta ruta.</div>`;
            return;
        }
        trips.sort((a, b) => a.direction_id - b.direction_id);

        let html = '<ul class="trip-list">';
        for (const trip of trips) {
            const direction = trip.direction_id === 0 ? "Ida" : "Vuelta";
            html += `
                <li class="trip-item" data-trip-id="${trip.trip_id}">
                    <strong>Viaje: ${direction}</strong>
                    <small>Trip ID: ${trip.trip_id}</small>
                    <small>Shape ID: ${trip.shape_id}</small>
                </li>
            `;
        }
        html += '</ul>';
        routeItemElement.innerHTML += html;
    } catch (e) {
        handleError(e.message);
    }
}

/**
 * Llama al 'main' y muestra la secuencia de paradas (¡CON BOTONES!)
 */
async function showSequenceForTrip(tripId, tripItemElement) {
    statusBar.innerText = `Cargando secuencia para ${tripId}...`;
    try {
        const sequence = await window.electronAPI.getStopSequenceForTrip(tripId);
        statusBar.innerText = "Secuencia cargada.";
        
        let html = '<ol class="sequence-list">';
        
        // Botón para añadir al INICIO (posición 1)
        html += `
            <li class="add-stop-placeholder">
                <button class="btn-add-to-seq" data-trip-id="${tripId}" data-sequence="1">+ Añadir aquí (Posición 1)</button>
            </li>
        `;

        if (sequence.length > 0) {
            for (const item of sequence) {
                let stopName = "Paradero no encontrado";
                if (item.stop_details) {
                    stopName = item.stop_details.stop_name;
                } else {
                    stopName = `<strong style="color: red;">¡ERROR! Paradero ${item.stop_id} no existe</strong>`;
                }
                
                // El item de la secuencia
                html += `
                    <li class="sequence-item">
                        <span>${item.stop_sequence}. ${stopName} <small>(ID: ${item.stop_id})</small></span>
                        <button class="btn-remove-from-seq" 
                                data-trip-id="${item.trip_id}" 
                                data-sequence="${item.stop_sequence}">X</button>
                    </li>
                `;
                
                // Botón para añadir DESPUÉS de este item
                html += `
                    <li class="add-stop-placeholder">
                        <button class="btn-add-to-seq" data-trip-id="${tripId}" data-sequence="${item.stop_sequence + 1}">+ Añadir aquí (Posición ${item.stop_sequence + 1})</button>
                    </li>
                `;
            }
        }
        html += '</ol>';
        tripItemElement.innerHTML += html;

    } catch (e) {
        handleError(e.message);
    }
}


// --- Funciones de Ayuda para Dibujar (Mapa) ---

function drawRouteList(routes) {
    if (!routes || routes.length === 0) {
        routeListContainer.innerHTML = "<p>No se encontraron rutas en routes.json.</p>";
        return;
    }
    
    routes.sort((a, b) => a.route_short_name.localeCompare(b.route_short_name, undefined, {numeric: true}));
    
    let html = '<ul>';
    for (const route of routes) {
        const color = route.route_color ? `#${route.route_color}` : '#888';
        html += `
            <li class="route-item" data-route-id="${route.route_id}">
                <strong style="color: ${color};">[${route.route_short_name}]</strong> ${route.route_long_name}
                <small>ID: ${route.route_id}</small>
            </li>
        `;
    }
    html += '</ul>';
    routeListContainer.innerHTML = html;
}

function drawMapData(stops, shapes) {
    stopsLayer.clearLayers();
    shapesLayer.clearLayers();

    if (stops) {
        stops.forEach(stop => {
            drawStopMarker(stop);
        });
    }
    if (shapes) {
        const groupedShapes = groupShapes(shapes);
        for (const shapeId in groupedShapes) {
            const polyline = L.polyline(groupedShapes[shapeId], {
                color: getRandomColor(shapeId), 
                weight: 3,
                opacity: 0.7
            });
            polyline.bindPopup(`Shape ID: ${shapeId}`);
            shapesLayer.addLayer(polyline);
        }
    }
}

function drawStopMarker(stop) {
    const marker = L.marker([stop.stop_lat, stop.stop_lon]);
    
    const popupContent = `
        <b>${stop.stop_name}</b><br>
        ID: ${stop.stop_id}<br><br>
        <button class="btn-delete-stop" data-stop-id="${stop.stop_id}">Borrar Paradero</button>
    `;
    marker.bindPopup(popupContent);
    stopsLayer.addLayer(marker);
}

function groupShapes(shapes) {
    const groups = {}; 
    for (const p of shapes) {
        if (!groups[p.shape_id]) groups[p.shape_id] = [];
        groups[p.shape_id].push({ 
            seq: p.shape_pt_sequence, 
            latlng: [p.shape_pt_lat, p.shape_pt_lon] 
        });
    }

    const polylines = {};
    for (const shapeId in groups) {
        polylines[shapeId] = groups[shapeId]
            .sort((a, b) => a.seq - b.seq)
            .map(p => p.latlng);
    }
    return polylines;
}

function getRandomColor(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) hash = str.charCodeAt(i) + ((hash << 5) - hash);
  let color = '#';
  for (let i = 0; i < 3; i++) {
    let value = (hash >> (i * 8)) & 0xFF;
    color += ('00' + value.toString(16)).substr(-2);
  }
  return color;
}

// --- Utilidad ---
function handleError(error) {
    const msg = error.message || error;
    console.error(msg);
    statusBar.innerText = `ERROR: ${msg}`;
    alert(msg);
}