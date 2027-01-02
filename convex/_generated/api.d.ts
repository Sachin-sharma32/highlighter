/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as ai from "../ai.js";
import type * as aiContext from "../aiContext.js";
import type * as aiUsage from "../aiUsage.js";
import type * as archive from "../archive.js";
import type * as auth from "../auth.js";
import type * as billing from "../billing.js";
import type * as books from "../books.js";
import type * as bunny from "../bunny.js";
import type * as collections from "../collections.js";
import type * as crons from "../crons.js";
import type * as embeddings from "../embeddings.js";
import type * as embeddingsDb from "../embeddingsDb.js";
import type * as errors from "../errors.js";
import type * as ext from "../ext.js";
import type * as extensionAuth from "../extensionAuth.js";
import type * as flashcards from "../flashcards.js";
import type * as fsrsEngine from "../fsrsEngine.js";
import type * as highlights from "../highlights.js";
import type * as http from "../http.js";
import type * as mcp from "../mcp.js";
import type * as mcpFlashcards from "../mcpFlashcards.js";
import type * as mcpInternal from "../mcpInternal.js";
import type * as mcpOAuth from "../mcpOAuth.js";
import type * as mcpOAuthMutations from "../mcpOAuthMutations.js";
import type * as mcpTokens from "../mcpTokens.js";
import type * as noteBodyHelpers from "../noteBodyHelpers.js";
import type * as noteFormat from "../noteFormat.js";
import type * as notes from "../notes.js";
import type * as notifications from "../notifications.js";
import type * as notificationsDispatch from "../notificationsDispatch.js";
import type * as plan from "../plan.js";
import type * as pomodoro from "../pomodoro.js";
import type * as settings from "../settings.js";
import type * as testing from "../testing.js";
import type * as todoHelpers from "../todoHelpers.js";
import type * as todos from "../todos.js";
import type * as tts from "../tts.js";
import type * as users from "../users.js";
import type * as validators from "../validators.js";
import type * as whiteboardBuilder from "../whiteboardBuilder.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  ai: typeof ai;
  aiContext: typeof aiContext;
  aiUsage: typeof aiUsage;
  archive: typeof archive;
  auth: typeof auth;
  billing: typeof billing;
  books: typeof books;
  bunny: typeof bunny;
  collections: typeof collections;
  crons: typeof crons;
  embeddings: typeof embeddings;
  embeddingsDb: typeof embeddingsDb;
  errors: typeof errors;
  ext: typeof ext;
  extensionAuth: typeof extensionAuth;
  flashcards: typeof flashcards;
  fsrsEngine: typeof fsrsEngine;
  highlights: typeof highlights;
  http: typeof http;
  mcp: typeof mcp;
  mcpFlashcards: typeof mcpFlashcards;
  mcpInternal: typeof mcpInternal;
  mcpOAuth: typeof mcpOAuth;
  mcpOAuthMutations: typeof mcpOAuthMutations;
  mcpTokens: typeof mcpTokens;
  noteBodyHelpers: typeof noteBodyHelpers;
  noteFormat: typeof noteFormat;
  notes: typeof notes;
  notifications: typeof notifications;
  notificationsDispatch: typeof notificationsDispatch;
  plan: typeof plan;
  pomodoro: typeof pomodoro;
  settings: typeof settings;
  testing: typeof testing;
  todoHelpers: typeof todoHelpers;
  todos: typeof todos;
  tts: typeof tts;
  users: typeof users;
  validators: typeof validators;
  whiteboardBuilder: typeof whiteboardBuilder;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
