import { createTypeaheadSolver } from './_typeahead-solver.js';

createTypeaheadSolver({
    sourceKey: 'beacons',
    inputId: 'BeaconInput',
    resultsId: 'searchResultsBeacon',
    solutionPrefix: 'beacon',
});
