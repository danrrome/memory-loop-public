import {createBatch,getBatch,listBatches,registerBatchImage,runBatch} from "./note-batches.mjs";
import { starterCatalog, installStarterPack } from "./starter/install.mjs";
import { updateAiConsent } from "./privacy/consent.mjs";
import {
  privacyStatus,
  verifyDeletion,
  requestDeletion,
} from "./privacy/deletion.mjs";
import { createExport, listExports, getExport } from "./privacy/exports.mjs";
import { getPresentation } from "./presentation.mjs";
import { createCapture, getCaptureStatus } from "./captures.mjs";
import { createGenerationJob } from "./generation-jobs.mjs";
import { generationUsage } from "./generation-budget.mjs";
import { suggestNote } from "./note-suggestions.mjs";
import { readProfile, updateProfile } from "./profile.mjs";
import {
  listDecks,
  getDeck,
  createDeck,
  updateDeck,
  deleteDeck,
} from "./decks.mjs";
import {
  repairNote,
  listNotes,
  getNote,
  createNote,
  updateNote,
  deleteNote,
} from "./notes.mjs";
import { listCards, getCardDetail, listNoteCards } from "./cards.mjs";
import { nextStudy, previewCard } from "./study.mjs";
import { submitReview, getReviewReceipt } from "./reviews.mjs";
import { getOwnerStatistics } from "./statistics.mjs";
import {
  mediaDownload,
  mediaContent,
  uploadMedia,
  uploadDigest,
  getMediaMetadata,
} from "./media.mjs";
import { createImportJob, getJob, cancelJob, listJobs } from "./jobs.mjs";
const routes = [
 {method:"GET",pattern:/^\/api\/v1\/captures\/([^/]+)$/,readOnly:true,query:[],run:getCaptureStatus},
 {method:"POST",pattern:/^\/api\/v1\/notes\/([^/]+)\/repair$/,json:true,idempotent:true,query:[],status:202,run:repairNote},
 {method:"POST",pattern:/^\/api\/v1\/batches$/,json:true,idempotent:true,query:[],status:201,run:createBatch},
 {method:"GET",pattern:/^\/api\/v1\/batches$/,readOnly:true,query:[],run:listBatches},
 {method:"GET",pattern:/^\/api\/v1\/batches\/([^/]+)$/,readOnly:true,query:[],run:getBatch},
 {method:"POST",pattern:/^\/api\/v1\/batches\/([^/]+)\/images$/,json:true,idempotent:true,query:[],run:registerBatchImage},
 {method:"POST",pattern:/^\/api\/v1\/batches\/([^/]+)\/run$/,json:true,idempotent:true,query:[],status:202,run:runBatch},
  {
    method: "POST",
    pattern: /^\/api\/v1\/starter-packs\/([^/]+)\/install$/,
    json: true,
    idempotent: true,
    query: [],
    run: installStarterPack,
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/starter-packs$/,
    readOnly: true,
    query: [],
    run: starterCatalog,
  },
  {
    method: "PATCH",
    pattern: /^\/api\/v1\/account\/privacy$/,
    json: true,
    exclusiveAccount: true,
    idempotent: true,
    run: updateAiConsent,
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/account\/privacy$/,
    readOnly: true,
    run: privacyStatus,
  },
  {
    method: "POST",
    pattern: /^\/api\/v1\/account\/deletion\/verify$/,
    json: true,
    run: verifyDeletion,
  },
  {
    method: "POST",
    pattern: /^\/api\/v1\/account\/deletion$/,
    json: true,
    status: 202,
    exclusiveAccount: true,
    run: requestDeletion,
  },
  {
    method: "POST",
    pattern: /^\/api\/v1\/account\/exports$/,
    json: true,
    idempotent: true,
    status: 202,
    run: createExport,
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/account\/exports$/,
    readOnly: true,
    run: listExports,
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/account\/exports\/([^/]+)\/content$/,
    readOnly: true,
    binaryResponse: true,
    run: getExport,
  },
  {
    method: "POST",
    pattern: /^\/api\/v1\/captures$/,
    json: true,
    query: [],
    idempotent: true,
    status: 201,
    run: createCapture,
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/generation-usage$/,
    readOnly: true,
    query: [],
    run: generationUsage,
  },
  {
    method: "POST",
    pattern: /^\/api\/v1\/jobs$/,
    json: true,
    query: [],
    idempotent: true,
    status: 202,
    run: createGenerationJob,
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/jobs$/,
    readOnly: true,
    query: ["cursor"],
    run: listJobs,
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/media\/([^/]+)$/,
    readOnly: true,
    query: [],
    run: getMediaMetadata,
  },
  {
    method: "POST",
    pattern: /^\/api\/v1\/notes\/suggestions$/,
    query: [],
    json: true,
    idempotent: true,
    run: suggestNote,
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/me$/,
    readOnly: true,
    query: [],
    run: readProfile,
  },
  {
    method: "PATCH",
    pattern: /^\/api\/v1\/me$/,
    query: [],
    json: true,
    idempotent: true,
    run: (c, u, x) => updateProfile(c, u, x.body),
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/decks$/,
    readOnly: true,
    query: ["cursor", "limit"],
    run: listDecks,
  },
  {
    method: "POST",
    pattern: /^\/api\/v1\/decks$/,
    query: [],
    json: true,
    idempotent: true,
    status: 201,
    run: createDeck,
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/decks\/([^/]+)$/,
    readOnly: true,
    query: ["include_children"],
    run: getDeck,
  },
  {
    method: "PATCH",
    pattern: /^\/api\/v1\/decks\/([^/]+)$/,
    query: [],
    json: true,
    idempotent: true,
    run: updateDeck,
  },
  {
    method: "DELETE",
    pattern: /^\/api\/v1\/decks\/([^/]+)$/,
    query: ["expected_version"],
    idempotent: true,
    status: 204,
    run: deleteDeck,
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/notes$/,
    readOnly: true,
    query: ["cursor", "limit", "q", "deck_id", "include_children"],
    run: listNotes,
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/cards$/,
    readOnly: true,
    query: ["cursor", "limit", "q", "deck_id", "include_children"],
    run: listCards,
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/notes\/([^/]+)$/,
    readOnly: true,
    query: [],
    run: getNote,
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/notes\/([^/]+)\/cards$/,
    readOnly: true,
    query: [],
    run: listNoteCards,
  },
  {
    method: "POST",
    pattern: /^\/api\/v1\/notes$/,
    query: [],
    json: true,
    idempotent: true,
    status: 201,
    run: createNote,
  },
  {
    method: "PATCH",
    pattern: /^\/api\/v1\/notes\/([^/]+)$/,
    query: [],
    json: true,
    idempotent: true,
    run: updateNote,
  },
  {
    method: "DELETE",
    pattern: /^\/api\/v1\/notes\/([^/]+)$/,
    query: ["expected_version"],
    idempotent: true,
    status: 204,
    run: deleteNote,
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/cards\/([^/]+)\/presentation$/,
    readOnly: true,
    query: [],
    run: getPresentation,
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/cards\/([^/]+)$/,
    readOnly: true,
    query: [],
    run: getCardDetail,
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/study\/next$/,
    readOnly: true,
    query: ["deck_id", "include_children"],
    run: nextStudy,
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/cards\/([^/]+)\/preview$/,
    readOnly: true,
    query: [],
    run: previewCard,
  },
  {
    method: "POST",
    pattern: /^\/api\/v1\/reviews$/,
    json: true,
    query: ["next", "deck_id", "include_children"],
    run: submitReview,
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/reviews\/([^/]+)$/,
    readOnly: true,
    query: [],
    run: getReviewReceipt,
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/statistics$/,
    readOnly: true,
    query: ["period", "deck_id", "include_children"],
    run: getOwnerStatistics,
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/media\/([^/]+)\/download$/,
    readOnly: true,
    query: [],
    run: mediaDownload,
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/media\/([^/]+)\/content$/,
    readOnly: true,
    query: ["ticket"],
    binaryResponse: true,
    run: mediaContent,
  },
  {
    method: "POST",
    pattern: /^\/api\/v1\/media$/,
    raw: true,
    query: [],
    idempotent: true,
    status: 201,
    payload: (x) => uploadDigest(x.upload),
    run: uploadMedia,
  },
  {
    method: "POST",
    pattern: /^\/api\/v1\/imports$/,
    json: true,
    query: [],
    idempotent: true,
    status: 202,
    run: createImportJob,
  },
  {
    method: "GET",
    pattern: /^\/api\/v1\/jobs\/([^/]+)$/,
    readOnly: true,
    query: [],
    run: getJob,
  },
  {
    method: "DELETE",
    pattern: /^\/api\/v1\/jobs\/([^/]+)$/,
    idempotent: true,
    query: [],
    run: cancelJob,
  },
];
export function findProductRoute(method, path) {
  for (const route of routes) {
    const match = route.pattern.exec(path);
    if (route.method === method && match)
      return { ...route, params: match.slice(1) };
  }
  return null;
}
