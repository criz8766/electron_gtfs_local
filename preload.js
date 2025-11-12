const { contextBridge, ipcRenderer } = require('electron');

// Exponemos funciones seguras al proceso de renderizado (renderer.js)
contextBridge.exposeInMainWorld('electronAPI', {
    // --- Funciones de Carga y Edición de Paraderos ---
    openDirectory: () => ipcRenderer.invoke('dialog:openDirectory'),
    removeStop: (stopId) => ipcRenderer.invoke('gtfs:removeStop', stopId),
    addStop: (stopData) => ipcRenderer.invoke('gtfs:addStop', stopData),
    
    // --- Funciones de Visualización de Secuencias ---
    getTripsForRoute: (routeId) => ipcRenderer.invoke('gtfs:getTripsForRoute', routeId),
    getStopSequenceForTrip: (tripId) => ipcRenderer.invoke('gtfs:getStopSequenceForTrip', tripId),

    // --- NUEVAS FUNCIONES (Para Editar Secuencias) ---

    /**
     * Pide al 'main.js' que elimine una parada de una secuencia.
     * @param {object} data - { tripId, stopSequence }
     * @returns {Promise<object>} - Una promesa que resuelve a { success: true } o { success: false, error: ... }
     */
    removeStopFromSequence: (data) => ipcRenderer.invoke('gtfs:removeStopFromSequence', data),

    /**
     * Pide al 'main.js' que añada una parada a una secuencia.
     * @param {object} data - { tripId, stopId, targetSequence }
     * @returns {Promise<object>} - Una promesa que resuelve a { success: true } o { success: false, error: ... }
     */
    addStopToSequence: (data) => ipcRenderer.invoke('gtfs:addStopToSequence', data)
});