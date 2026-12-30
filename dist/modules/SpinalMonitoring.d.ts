import { SpinalListenerModel } from "spinal-model-bacnet";
import { SpinalDevice } from "./SpinalDevice";
declare class SpinalMonitoring {
    private queue;
    private priorityQueue;
    private initIsProcessing;
    private _controlPointsInitialized;
    private intervalTimesMap;
    private binded;
    private devices;
    private _itemToAddToMap;
    private _endpointsCreationQueue;
    /** automates dont les points sont encore en création : pas encore lus par la supervision */
    private _awaitingEndpoints;
    /** dernier démarrage de chaque automate : un démarrage plus ancien (arrêt puis relance) ne doit plus rien faire */
    private _startTokens;
    private _isProcessingEndpointCreation;
    private _profileReloads;
    private _runningIntervals;
    private _writeRefreshes;
    private static instance;
    private constructor();
    static getInstance(): SpinalMonitoring;
    addToMonitoringList(spinalListenerModel: SpinalListenerModel): Promise<void>;
    private init;
    /**
     * Applique le profil courant à un automate supervisé, sans le redémarrer : ses intervalles sont
     * remplacés (les lectures en cours continuent) et seuls les points COV ajoutés ou retirés sont
     * abonnés ou désabonnés. Les appels pour un même automate sont exécutés l'un après l'autre.
     */
    reloadDeviceProfile(device: SpinalDevice): Promise<void>;
    private _reloadDeviceProfile;
    /**
     * Relit un point juste après sa commande, sans attendre le prochain passage de son intervalle.
     * Sans effet si l'automate n'est pas supervisé ou si le point n'est pas dans le graphe. Ne lève jamais d'erreur : la lecture périodique reste active.
     */
    refreshAfterWrite(request: any, delays?: number[]): Promise<void>;
    /** nombre d'automates supervisés et d'intervalles de lecture (santé de l'organ) */
    stats(): {
        devices: number;
        intervals: number;
    };
    /** points du profil : tous, ceux en COV et les intervalles de lecture périodique */
    private _splitProfileData;
    /**
     * Création des points manquants, plusieurs automates à la fois (ENDPOINT_CREATION_CONCURRENCY, 3 par défaut) :
     * le service sérialise déjà les lectures lourdes d'un même automate, et un automate lent ne retarde plus les autres.
     */
    private processToEndpointsCreation;
    private _processToAddItemToMap;
    startDeviceInitialisation(): Promise<void>;
    startMonitoring(): Promise<void>;
    private requeueIfNotReady;
    private triggerIntervalUpdate;
    private _initListenerModels;
    private _initAllDevices;
    private _initDevice;
    private _bindDeviceListener;
    private _handleMonitoredDevice;
    private _handleStoppedDevice;
    private _addToCovQueue;
    private _addToIntervalQueue;
    /**
     *  Add an item to the monitoring map and priority queue
     * @param id
     * @param interval
     * @param func
     */
    private _addDeviceIntervalsToMonitoringMap;
    private _addDeviceIntervalToMonitoringMap;
    private _addToPriorityQueue;
    private removeFromMonitoringMaps;
    private launchUpdating;
    /** Met en file la création des points d'un automate ; la promesse est résolue une fois traitée (réussie ou non). */
    private _addToEndpointCreationQueue;
    private waitFct;
    private _waitEndpointCreation;
}
declare const spinalMonitoring: SpinalMonitoring;
export default spinalMonitoring;
export { spinalMonitoring };
