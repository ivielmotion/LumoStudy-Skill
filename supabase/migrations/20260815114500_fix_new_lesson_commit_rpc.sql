-- 20260815114500_fix_new_lesson_commit_rpc.sql
-- Corrección de RPC para permitir commit atómico de lecciones nuevas cuyos conceptos se insertan en la misma transacción.

CREATE SCHEMA IF NOT EXISTS private;

CREATE OR REPLACE FUNCTION private.commit_lesson_and_course_knowledge_rpc(
    p_course_id VARCHAR,
    p_lesson_id VARCHAR,
    p_summary TEXT,
    p_lesson_knowledge JSONB,
    p_course_knowledge JSONB,
    p_relations JSONB,
    p_material_id VARCHAR,
    p_material_status VARCHAR
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    item JSONB;
    ev_item JSONB;
    ref TEXT;
BEGIN
    -- Validaciones defensivas de JSONB
    IF p_lesson_knowledge IS NULL OR jsonb_typeof(p_lesson_knowledge) <> 'array' THEN
        RAISE EXCEPTION 'p_lesson_knowledge debe ser un array JSONB';
    END IF;
    IF p_course_knowledge IS NULL OR jsonb_typeof(p_course_knowledge) <> 'array' THEN
        RAISE EXCEPTION 'p_course_knowledge debe ser un array JSONB';
    END IF;
    IF p_relations IS NULL OR jsonb_typeof(p_relations) <> 'array' THEN
        RAISE EXCEPTION 'p_relations debe ser un array JSONB';
    END IF;

    -- Validar lección
    IF NOT EXISTS (SELECT 1 FROM public.courses WHERE id = p_course_id) THEN
        RAISE EXCEPTION 'Curso no encontrado';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.lessons WHERE id = p_lesson_id AND course_id = p_course_id) THEN
        RAISE EXCEPTION 'Lección % no pertenece al curso %', p_lesson_id, p_course_id;
    END IF;

    -- Validar material
    IF NOT EXISTS (SELECT 1 FROM public.source_materials WHERE id = p_material_id AND course_id = p_course_id AND lesson_id = p_lesson_id) THEN
        RAISE EXCEPTION 'Material % no pertenece a la lección % del curso %', p_material_id, p_lesson_id, p_course_id;
    END IF;

    -- Actualizar lección
    IF p_material_status NOT IN ('ready', 'error') THEN
        RAISE EXCEPTION 'Estado de material inválido';
    END IF;

    FOR item IN SELECT value FROM jsonb_array_elements(p_lesson_knowledge) AS elem(value)
    LOOP
        IF jsonb_typeof(item) <> 'object'
           OR NULLIF(item->>'id', '') IS NULL
           OR NULLIF(item->>'type', '') IS NULL
           OR NULLIF(item->>'title', '') IS NULL
           OR NULLIF(item->>'explanation', '') IS NULL
           OR NULLIF(item->>'importance', '') IS NULL THEN
            RAISE EXCEPTION 'Concepto local inválido';
        END IF;
        IF item ? 'sourceRefs' AND jsonb_typeof(item->'sourceRefs') <> 'array' THEN
            RAISE EXCEPTION 'sourceRefs de concepto local inválido';
        END IF;
        IF item ? 'sourceRefs' THEN
            FOR ref IN SELECT jsonb_array_elements_text(item->'sourceRefs')
            LOOP
                IF NOT EXISTS (
                    SELECT 1 FROM public.source_fragments
                    WHERE id = ref AND lesson_id = p_lesson_id
                ) THEN
                    RAISE EXCEPTION 'sourceRef de concepto local inválido';
                END IF;
            END LOOP;
        END IF;
    END LOOP;

    FOR item IN SELECT value FROM jsonb_array_elements(p_course_knowledge) AS elem(value)
    LOOP
        IF NULLIF(item->>'courseId', '') IS DISTINCT FROM p_course_id THEN
            RAISE EXCEPTION 'Curso de concepto curricular inválido';
        END IF;
        IF jsonb_typeof(item) <> 'object'
           OR NULLIF(item->>'id', '') IS NULL
           OR NULLIF(item->>'type', '') IS NULL
           OR NULLIF(item->>'title', '') IS NULL
           OR NULLIF(item->>'explanation', '') IS NULL
           OR NULLIF(item->>'importance', '') IS NULL
           OR NULLIF(item->>'scope', '') IS NULL
           OR NOT (item ? 'evidence')
           OR jsonb_typeof(item->'evidence') <> 'array' THEN
            RAISE EXCEPTION 'Concepto curricular o evidencias inválidos';
        END IF;
        FOR ev_item IN SELECT value FROM jsonb_array_elements(item->'evidence') AS elem(value)
        LOOP
            IF jsonb_typeof(ev_item) <> 'object'
               OR NULLIF(ev_item->>'lessonId', '') IS NULL
               OR NULLIF(ev_item->>'lessonKnowledgeItemId', '') IS NULL
               OR NOT (ev_item ? 'sourceRefs')
               OR jsonb_typeof(ev_item->'sourceRefs') <> 'array' THEN
                RAISE EXCEPTION 'Evidencia inválida';
            END IF;
            IF NOT EXISTS (
                SELECT 1 FROM public.lesson_knowledge_items
                WHERE course_id = p_course_id
                  AND lesson_id = (ev_item->>'lessonId')::VARCHAR
                  AND id = (ev_item->>'lessonKnowledgeItemId')::VARCHAR
            ) AND NOT (
                (ev_item->>'lessonId')::VARCHAR = p_lesson_id AND EXISTS (
                    SELECT 1 FROM jsonb_array_elements(p_lesson_knowledge) lk
                    WHERE lk->>'id' = (ev_item->>'lessonKnowledgeItemId')::VARCHAR
                )
            ) THEN
                RAISE EXCEPTION 'Concepto local de evidencia inválido';
            END IF;
            FOR ref IN SELECT jsonb_array_elements_text(ev_item->'sourceRefs')
            LOOP
                IF NOT EXISTS (
                    SELECT 1 FROM public.source_fragments
                    WHERE id = ref AND lesson_id = (ev_item->>'lessonId')::VARCHAR
                ) THEN
                    RAISE EXCEPTION 'sourceRef de evidencia inválido';
                END IF;
            END LOOP;
        END LOOP;
    END LOOP;

    FOR item IN SELECT value FROM jsonb_array_elements(p_relations) AS elem(value)
    LOOP
        IF jsonb_typeof(item) <> 'object'
           OR NULLIF(item->>'id', '') IS NULL
           OR NULLIF(item->>'sourceItemId', '') IS NULL
           OR NULLIF(item->>'targetItemId', '') IS NULL
           OR NULLIF(item->>'relationType', '') IS NULL
           OR NULLIF(item->>'description', '') IS NULL THEN
            RAISE EXCEPTION 'Relación inválida';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_course_knowledge) k WHERE k->>'id' = item->>'sourceItemId')
           OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_course_knowledge) k WHERE k->>'id' = item->>'targetItemId') THEN
            RAISE EXCEPTION 'Relación apunta a un concepto inexistente';
        END IF;
        IF (NULLIF(item->>'originLessonId', '') IS NULL) <> (NULLIF(item->>'originKnowledgeItemId', '') IS NULL) THEN
            RAISE EXCEPTION 'Origen de relación incompleto';
        END IF;
        IF NULLIF(item->>'originLessonId', '') IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM public.lesson_knowledge_items
            WHERE course_id = p_course_id
              AND lesson_id = (item->>'originLessonId')::VARCHAR
              AND id = (item->>'originKnowledgeItemId')::VARCHAR
        ) AND NOT (
            (item->>'originLessonId')::VARCHAR = p_lesson_id AND EXISTS (
                SELECT 1 FROM jsonb_array_elements(p_lesson_knowledge) lk
                WHERE lk->>'id' = (item->>'originKnowledgeItemId')::VARCHAR
            )
        ) THEN
            RAISE EXCEPTION 'Origen de relación inválido';
        END IF;
    END LOOP;

    UPDATE public.lessons 
    SET summary = p_summary 
    WHERE id = p_lesson_id AND course_id = p_course_id;

    -- Reemplazar conceptos locales
    DELETE FROM public.lesson_knowledge_items 
    WHERE lesson_id = p_lesson_id AND course_id = p_course_id;

    FOR item IN SELECT * FROM jsonb_array_elements(p_lesson_knowledge)
    LOOP
        INSERT INTO public.lesson_knowledge_items (id, course_id, lesson_id, type, title, explanation, importance, source_quote, source_refs, scope)
        VALUES (
            (item->>'id')::VARCHAR,
            p_course_id,
            p_lesson_id,
            (item->>'type')::VARCHAR,
            (item->>'title')::TEXT,
            (item->>'explanation')::TEXT,
            (item->>'importance')::VARCHAR,
            (item->>'sourceQuote')::TEXT,
            COALESCE((item->'sourceRefs'), '[]'::jsonb),
            COALESCE((item->>'scope'), 'general')::VARCHAR
        );
    END LOOP;

    -- Reemplazar conceptos acumulativos
    DELETE FROM public.course_knowledge_items WHERE course_id = p_course_id;
    FOR item IN SELECT * FROM jsonb_array_elements(p_course_knowledge)
    LOOP
        INSERT INTO public.course_knowledge_items (id, course_id, type, title, explanation, importance, scope, updated_at)
        VALUES (
            (item->>'id')::VARCHAR,
            p_course_id,
            (item->>'type')::VARCHAR,
            (item->>'title')::TEXT,
            (item->>'explanation')::TEXT,
            (item->>'importance')::VARCHAR,
            (item->>'scope')::VARCHAR,
            NOW()
        );

        IF item ? 'evidence' AND jsonb_typeof(item->'evidence') = 'array' THEN
            FOR ev_item IN SELECT * FROM jsonb_array_elements(item->'evidence')
            LOOP
                INSERT INTO public.course_knowledge_evidence (course_id, course_knowledge_item_id, lesson_id, lesson_knowledge_item_id, source_refs)
                VALUES (
                    p_course_id,
                    (item->>'id')::VARCHAR,
                    (ev_item->>'lessonId')::VARCHAR,
                    (ev_item->>'lessonKnowledgeItemId')::VARCHAR,
                    COALESCE((ev_item->'sourceRefs'), '[]'::jsonb)
                )
                ON CONFLICT (course_id, course_knowledge_item_id, lesson_id, lesson_knowledge_item_id) DO NOTHING;
            END LOOP;
        END IF;
    END LOOP;

    -- Reemplazar relaciones
    DELETE FROM public.knowledge_relations WHERE course_id = p_course_id;
    FOR item IN SELECT * FROM jsonb_array_elements(p_relations)
    LOOP
        INSERT INTO public.knowledge_relations (id, course_id, source_item_id, target_item_id, relation_type, description, origin_lesson_id, origin_knowledge_item_id)
        VALUES (
            (item->>'id')::VARCHAR,
            p_course_id,
            (item->>'sourceItemId')::VARCHAR,
            (item->>'targetItemId')::VARCHAR,
            (item->>'relationType')::VARCHAR,
            (item->>'description')::TEXT,
            (item->>'originLessonId')::VARCHAR,
            (item->>'originKnowledgeItemId')::VARCHAR
        );
    END LOOP;

    -- Actualizar estado del material
    UPDATE public.source_materials 
    SET status = p_material_status 
    WHERE id = p_material_id AND course_id = p_course_id;

END;
$$;

REVOKE ALL ON FUNCTION private.commit_lesson_and_course_knowledge_rpc(VARCHAR, VARCHAR, TEXT, JSONB, JSONB, JSONB, VARCHAR, VARCHAR) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.commit_lesson_and_course_knowledge_rpc(VARCHAR, VARCHAR, TEXT, JSONB, JSONB, JSONB, VARCHAR, VARCHAR) TO service_role;
