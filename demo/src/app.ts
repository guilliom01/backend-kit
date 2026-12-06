import { Elysia } from "elysia";
import { files } from "./http/files.ts";
import { images } from "./http/images.ts";

export const app = new Elysia({ prefix: "/api" }).use(images).use(files);
