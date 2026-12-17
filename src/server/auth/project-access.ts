import { PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";

export async function assertProjectAccess(
    db: PrismaClient,
    projectId?: string,
    userId?: string
) {
    const project = await db.project.findFirst({
        where: {
            id: projectId,
            deletedAt: null,
            userToProjects: { some: { userId } },
        },
        select: { id: true, githubUrl: true },
    });

    if (!project) {
        throw new TRPCError({
            code: "NOT_FOUND",
            message: "Project not found or you don't have access.",
        });
    }
    return project
}