import { createTypeaheadSolver } from './_typeahead-solver.js';

createTypeaheadSolver({
    pageId: 'Beacon',
    sourceKey: 'beacons',
    inputId: 'BeaconInput',
    resultsId: 'searchResultsBeacon',
    solutionPrefix: 'beacon',
});
