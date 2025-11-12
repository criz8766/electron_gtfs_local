/*
* El "Cerebro" de la aplicación (Proceso Principal de Electron)
* Actualizado con lógica para EDITAR secuencias de viaje (stop_times).
*/
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs').promises;

// --- INICIO: Lógica del Editor GTFS (El "Motor") ---

class GtfsEditor {
    constructor() {
        this.dir = null; 
        this.data = {}; 
        this.stopsMap = new Map();
        this.isLoaded = false;
    }

    // Carga los 6 archivos JSON en memoria (sin cambios)
    async loadData(directoryPath) {
        this.dir = directoryPath;
        try {
            console.log(`Cargando datos desde: ${this.dir}`);
            const requiredFiles = ['routes.json', 'stops.json', 'trips.json', 'shapes.json', 'stop_times.json', 'version.json'];
            
            for (const file of requiredFiles) {
                await fs.access(path.join(this.dir, file));
            }

            const [routes, stops, trips, shapes, stopTimes] = await Promise.all([
                fs.readFile(path.join(this.dir, 'routes.json'), 'utf8'),
                fs.readFile(path.join(this.dir, 'stops.json'), 'utf8'),
                fs.readFile(path.join(this.dir, 'trips.json'), 'utf8'),
                fs.readFile(path.join(this.dir, 'shapes.json'), 'utf8'),
                fs.readFile(path.join(this.dir, 'stop_times.json'), 'utf8')
            ]);

            this.data.routes = JSON.parse(routes);
            this.data.stops = JSON.parse(stops);
            this.data.trips = JSON.parse(trips);
            this.data.shapes = JSON.parse(shapes);
            this.data.stopTimes = JSON.parse(stopTimes);

            this.stopsMap.clear();
            for (const stop of this.data.stops) {
                this.stopsMap.set(stop.stop_id, stop);
            }

            console.log("Datos GTFS cargados en memoria.");
            this.isLoaded = true;
            
            return { 
                stops: this.data.stops, 
                shapes: this.data.shapes, 
                routes: this.data.routes 
            };

        } catch (err) {
            console.error("Error al cargar los archivos GTFS:", err);
            this.isLoaded = false;
            return { error: `Error: ${err.message}. ¿Están todos los 6 archivos JSON en la carpeta?` };
        }
    }

    // Guarda un archivo específico (y actualiza la versión) (sin cambios)
    async saveData(fileKey) {
        if (!this.isLoaded) throw new Error("No hay datos cargados para guardar.");
        const dataToSave = this.data[fileKey];
        const filePath = path.join(this.dir, `${fileKey}.json`);
        await fs.writeFile(filePath, JSON.stringify(dataToSave, null, 2));
        await this.updateVersion();
        console.log(`¡Archivo ${fileKey}.json guardado!`);
    }

    // Actualiza el version.json (sin cambios)
    async updateVersion() {
        const versionPath = path.join(this.dir, 'version.json');
        const newVersionData = {
            version: new Date().getTime(),
            lastUpdated: new Date().toISOString()
        };
        await fs.writeFile(versionPath, JSON.stringify(newVersionData));
    }

    // --- LÓGICA DE EDICIÓN ---

    // (Función existente, sin cambios)
    async removeStop(stopId) {
        if (!this.isLoaded) throw new Error("No hay datos cargados.");
        console.log(`Iniciando borrado de stop_id: ${stopId}`);
        const stopIndex = this.data.stops.findIndex(s => s.stop_id === stopId);
        if (stopIndex === -1) throw new Error(`El paradero ${stopId} no existe.`);

        this.data.stops.splice(stopIndex, 1);
        this.stopsMap.delete(stopId); 

        const originalCount = this.data.stopTimes.length;
        this.data.stopTimes = this.data.stopTimes.filter(st => st.stop_id !== stopId);
        const removedCount = originalCount - this.data.stopTimes.length;

        try {
            await this.saveData('stops');
            await this.saveData('stopTimes');
            console.log(`Borrado de ${stopId} completado.`);
            return { success: true, removedFromStopTimes: removedCount };
        } catch (err) {
            console.error("Error crítico al guardar:", err);
            return { success: false, error: err.message };
        }
    }
    
    // (Función existente, sin cambios)
    async addStop(stopData) {
        if (!this.isLoaded) throw new Error("No hay datos cargados.");
        console.log("Añadiendo nuevo paradero:", stopData);
        
        if (this.data.stops.some(s => s.stop_id === stopData.id)) {
            throw new Error(`El ID de paradero ${stopData.id} ya existe.`);
        }
        
        const newStop = {
            stop_id: stopData.id,
            stop_name: stopData.name,
            stop_lat: stopData.lat,
            stop_lon: stopData.lon
        };
        
        this.data.stops.push(newStop);
        this.stopsMap.set(newStop.stop_id, newStop); 

        try {
            await this.saveData('stops');
            return { success: true, newStop: newStop };
        } catch (err) {
            console.error("Error guardando nuevo paradero:", err);
            this.data.stops.pop();
            this.stopsMap.delete(newStop.stop_id);
            return { success: false, error: err.message };
        }
    }

    // (Función existente, sin cambios)
    async getTripsForRoute(routeId) {
        if (!this.isLoaded) throw new Error("Datos no cargados.");
        return this.data.trips.filter(trip => trip.route_id === routeId);
    }

    // (Función existente, sin cambios)
    async getStopSequenceForTrip(tripId) {
        if (!this.isLoaded) throw new Error("Datos no cargados.");
        
        const stopTimes = this.data.stopTimes
            .filter(st => st.trip_id === tripId)
            .sort((a, b) => a.stop_sequence - b.stop_sequence);
            
        const sequenceWithDetails = stopTimes.map(st => {
            const stopDetails = this.stopsMap.get(st.stop_id) || null;
            return {
                trip_id: st.trip_id, // <-- Añadido trip_id para contexto
                stop_id: st.stop_id,
                stop_sequence: st.stop_sequence,
                stop_details: stopDetails 
            };
        });
        
        return sequenceWithDetails;
    }

    // --- NUEVAS FUNCIONES PARA EDITAR SECUENCIAS ---

    /**
     * Elimina una parada de una secuencia de viaje (stop_times.json)
     * y re-numera las paradas siguientes.
     */
    async removeStopFromSequence(tripId, stopSequence) {
        if (!this.isLoaded) throw new Error("Datos no cargados.");
        console.log(`Borrando parada (secuencia ${stopSequence}) del viaje ${tripId}`);
        
        // Encontrar el índice del item a borrar
        const indexToRemove = this.data.stopTimes.findIndex(
            st => st.trip_id === tripId && st.stop_sequence === stopSequence
        );
        
        if (indexToRemove === -1) {
            throw new Error("No se encontró la parada en la secuencia.");
        }
        
        // 1. Borrar el item
        this.data.stopTimes.splice(indexToRemove, 1);
        
        // 2. Obtener todas las paradas restantes de ESE viaje
        const remainingStops = this.data.stopTimes
            .filter(st => st.trip_id === tripId)
            .sort((a, b) => a.stop_sequence - b.stop_sequence);
            
        // 3. Re-numerar la secuencia para que sea consecutiva (1, 2, 3...)
        for (let i = 0; i < remainingStops.length; i++) {
            remainingStops[i].stop_sequence = i + 1;
        }
        
        try {
            await this.saveData('stopTimes'); // Guardar el archivo stop_times.json
            return { success: true };
        } catch (err) {
            console.error("Error guardando stopTimes:", err);
            // (Aquí faltaría una lógica de "rollback" o recargar datos)
            return { success: false, error: err.message };
        }
    }

    /**
     * Añade una parada a una secuencia de viaje (stop_times.json)
     * en una posición específica y re-numera las siguientes.
     */
    async addStopToSequence(tripId, stopId, targetSequence) {
        if (!this.isLoaded) throw new Error("Datos no cargados.");
        console.log(`Añadiendo parada ${stopId} al viaje ${tripId} en la secuencia ${targetSequence}`);

        // 1. Obtener todas las paradas que necesitan ser "empujadas"
        // (aquellas en la misma secuencia o después)
        const stopsToShift = this.data.stopTimes
            .filter(st => st.trip_id === tripId && st.stop_sequence >= targetSequence)
            .sort((a, b) => b.stop_sequence - a.stop_sequence); // Ordenar DESCENDENTE
            
        // 2. Re-numerar (empujar)
        // Al ir en descendente, evitamos colisiones (ej: 5->6, 4->5, 3->4)
        for (const stop of stopsToShift) {
            stop.stop_sequence += 1;
        }
        
        // 3. Crear y añadir la nueva parada
        const newStopTime = {
            trip_id: tripId,
            stop_id: stopId,
            stop_sequence: targetSequence
        };
        this.data.stopTimes.push(newStopTime);
        
        try {
            await this.saveData('stopTimes'); // Guardar el archivo stop_times.json
            return { success: true };
        } catch (err) {
            console.error("Error guardando stopTimes:", err);
            // (Faltaría lógica de rollback)
            return { success: false, error: err.message };
        }
    }

}
// --- FIN: Lógica del Editor GTFS ---


// --- INICIO: Lógica de Electron ---
const gtfsEditor = new GtfsEditor(); 

const createWindow = () => {
    const win = new BrowserWindow({
        width: 1200, 
        height: 800,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js') 
        }
    });
    win.loadFile('index.html');
    // win.webContents.openDevTools(); 
};

app.whenReady().then(() => {
    // --- IPC Handlers (El "API" de nuestra app) ---
    
    // 1. Abrir un directorio (sin cambios)
    ipcMain.handle('dialog:openDirectory', async () => {
        const { canceled, filePaths } = await dialog.showOpenDialog({ properties: ['openDirectory'] });
        if (canceled) return null;
        const directoryPath = filePaths[0];
        const result = await gtfsEditor.loadData(directoryPath); 
        if (result.error) return { error: result.error };
        return { path: directoryPath, data: result };
    });

    // 2. Borrar un paradero (sin cambios)
    ipcMain.handle('gtfs:removeStop', (event, stopId) => {
        return gtfsEditor.removeStop(stopId);
    });

    // 3. Añadir un paradero (sin cambios)
    ipcMain.handle('gtfs:addStop', (event, stopData) => {
        return gtfsEditor.addStop(stopData);
    });

    // 4. Obtener viajes (sin cambios)
    ipcMain.handle('gtfs:getTripsForRoute', (event, routeId) => {
        return gtfsEditor.getTripsForRoute(routeId);
    });

    // 5. Obtener secuencia (sin cambios)
    ipcMain.handle('gtfs:getStopSequenceForTrip', (event, tripId) => {
        return gtfsEditor.getStopSequenceForTrip(tripId);
    });

    // --- NUEVOS HANDLERS (Para Editar Secuencias) ---

    // 6. Eliminar una parada de una secuencia
    ipcMain.handle('gtfs:removeStopFromSequence', (event, { tripId, stopSequence }) => {
        return gtfsEditor.removeStopFromSequence(tripId, stopSequence);
    });

    // 7. Añadir una parada a una secuencia
    ipcMain.handle('gtfs:addStopToSequence', (event, { tripId, stopId, targetSequence }) => {
        return gtfsEditor.addStopToSequence(tripId, stopId, targetSequence);
    });


    createWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});
// --- FIN: Lógica de Electron ---