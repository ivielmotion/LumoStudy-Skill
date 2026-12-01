-- Migración para crear la RPC de importación transaccional segura y corregida de un curso completo
-- Firma de la función: private.import_course_snapshot_rpc(snapshot JSONB)

CREATE OR REPLACE FUNCTION private.import_course_snapshot_rpc(snapshot JSONB)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_course_id VARCHAR(128);
  v_count INTEGER;
  r RECORD;
  v_lock_key INT8;
BEGIN
  -- 1. Validaciones iniciales del snapshot JSONB
  IF snapshot IS NULL THEN
    RAISE EXCEPTION 'El snapshot proporcionado es NULL';
  END IF;

  IF jsonb_typeof(snapshot->'course') <> 'object' THEN
    RAISE EXCEPTION 'El snapshot debe contener un objeto "course" válido';
  END IF;

  v_course_id := snapshot->'course'->>'id';
  IF v_course_id IS NULL OR TRIM(v_course_id) = '' THEN
    RAISE EXCEPTION 'El course.id del snapshot es requerido y no puede estar vacío';
  END IF;

  -- 2. Bloqueo transaccional de concurrencia seguro por course_id
  v_lock_key := ('x' || substr(md5(v_course_id), 1, 16))::bit(64)::int8;
  PERFORM pg_advisory_xact_lock(v_lock_key);

  -- 3. Asegurar que no existe colisión de ID del curso (evitar sobreescritura)
  SELECT COUNT(*) INTO v_count FROM public.courses WHERE id = v_course_id;
  IF v_count > 0 THEN
    RAISE EXCEPTION 'El curso con ID % ya existe en Supabase. No se permite sobrescribir.', v_course_id;
  END IF;

  -- 4. Inserción ordenada respetando la integridad referencial

  -- A. Curso
  INSERT INTO public.courses (id, title, description, created_at)
  VALUES (
    v_course_id,
    snapshot->'course'->>'title',
    COALESCE(snapshot->'course'->>'description', ''),
    COALESCE((snapshot->'course'->>'created_at')::TIMESTAMPTZ, NOW())
  );

  -- B. Unidades
  FOR r IN SELECT * FROM jsonb_to_recordset(snapshot->'units') AS x(id VARCHAR(128), course_id VARCHAR(128), title TEXT, "order" INTEGER) LOOP
    IF r.course_id <> v_course_id THEN
      RAISE EXCEPTION 'Unidad % pertenece a curso ajeno %', r.id, r.course_id;
    END IF;
    INSERT INTO public.units (id, course_id, title, "order")
    VALUES (r.id, v_course_id, r.title, r.order);
  END LOOP;

  -- C. Lecciones
  FOR r IN SELECT * FROM jsonb_to_recordset(snapshot->'lessons') AS x(id VARCHAR(128), course_id VARCHAR(128), unit_id VARCHAR(128), title TEXT, "order" INTEGER, summary TEXT) LOOP
    IF r.course_id <> v_course_id THEN
      RAISE EXCEPTION 'Lección % pertenece a curso ajeno %', r.id, r.course_id;
    END IF;
    INSERT INTO public.lessons (id, course_id, unit_id, title, "order", summary)
    VALUES (r.id, v_course_id, r.unit_id, r.title, r.order, COALESCE(r.summary, ''));
  END LOOP;

  -- D. Materiales Fuente
  FOR r IN SELECT * FROM jsonb_to_recordset(snapshot->'source_materials') AS x(id VARCHAR(128), course_id VARCHAR(128), lesson_id VARCHAR(128), title TEXT, file_name TEXT, file_type TEXT, text_content TEXT, status VARCHAR(64), uploaded_at TIMESTAMPTZ, content_hash VARCHAR(128), storage_path TEXT) LOOP
    IF r.course_id <> v_course_id THEN
      RAISE EXCEPTION 'Material % pertenece a curso ajeno %', r.id, r.course_id;
    END IF;
    INSERT INTO public.source_materials (id, course_id, lesson_id, title, file_name, file_type, text_content, status, uploaded_at, content_hash, storage_path)
    VALUES (r.id, v_course_id, r.lesson_id, r.title, r.file_name, r.file_type, r.text_content, COALESCE(r.status, 'ready'), COALESCE(r.uploaded_at, NOW()), r.content_hash, r.storage_path);
  END LOOP;

  -- E. Fragmentos Fuente
  FOR r IN SELECT * FROM jsonb_to_recordset(snapshot->'source_fragments') AS x(id VARCHAR(128), lesson_id VARCHAR(128), material_id VARCHAR(128), text TEXT, "order" INTEGER) LOOP
    INSERT INTO public.source_fragments (id, lesson_id, material_id, text, "order")
    VALUES (r.id, r.lesson_id, r.material_id, r.text, r.order);
  END LOOP;

  -- F. Conceptos de Lección
  FOR r IN SELECT * FROM jsonb_to_recordset(snapshot->'lesson_knowledge_items') AS x(id VARCHAR(128), course_id VARCHAR(128), lesson_id VARCHAR(128), type VARCHAR(64), title TEXT, explanation TEXT, importance VARCHAR(32), source_quote TEXT, source_refs JSONB, scope VARCHAR(64)) LOOP
    IF r.course_id <> v_course_id THEN
      RAISE EXCEPTION 'Concepto de lección % pertenece a curso ajeno %', r.id, r.course_id;
    END IF;
    INSERT INTO public.lesson_knowledge_items (id, course_id, lesson_id, type, title, explanation, importance, source_quote, source_refs, scope)
    VALUES (r.id, v_course_id, r.lesson_id, r.type, r.title, r.explanation, r.importance, r.source_quote, COALESCE(r.source_refs, '[]'::jsonb), COALESCE(r.scope, 'general'));
  END LOOP;

  -- G. Conceptos del Curso
  FOR r IN SELECT * FROM jsonb_to_recordset(snapshot->'course_knowledge_items') AS x(id VARCHAR(128), course_id VARCHAR(128), type VARCHAR(64), title TEXT, explanation TEXT, importance VARCHAR(32), scope VARCHAR(64)) LOOP
    IF r.course_id <> v_course_id THEN
      RAISE EXCEPTION 'Concepto de curso % pertenece a curso ajeno %', r.id, r.course_id;
    END IF;
    INSERT INTO public.course_knowledge_items (id, course_id, type, title, explanation, importance, scope)
    VALUES (r.id, v_course_id, r.type, r.title, r.explanation, r.importance, r.scope);
  END LOOP;

  -- H. Evidencias
  FOR r IN SELECT * FROM jsonb_to_recordset(snapshot->'course_knowledge_evidence') AS x(course_id VARCHAR(128), course_knowledge_item_id VARCHAR(128), lesson_id VARCHAR(128), lesson_knowledge_item_id VARCHAR(128), source_refs JSONB) LOOP
    IF r.course_id <> v_course_id THEN
      RAISE EXCEPTION 'Evidencia pertenece a curso ajeno %', r.course_id;
    END IF;
    INSERT INTO public.course_knowledge_evidence (course_id, course_knowledge_item_id, lesson_id, lesson_knowledge_item_id, source_refs)
    VALUES (v_course_id, r.course_knowledge_item_id, r.lesson_id, r.lesson_knowledge_item_id, COALESCE(r.source_refs, '[]'::jsonb));
  END LOOP;

  -- I. Relaciones de Conocimiento
  FOR r IN SELECT * FROM jsonb_to_recordset(snapshot->'knowledge_relations') AS x(id VARCHAR(128), course_id VARCHAR(128), source_item_id VARCHAR(128), target_item_id VARCHAR(128), relation_type VARCHAR(64), description TEXT, origin_lesson_id VARCHAR(128), origin_knowledge_item_id VARCHAR(128)) LOOP
    IF r.course_id <> v_course_id THEN
      RAISE EXCEPTION 'Relación % pertenece a curso ajeno %', r.id, r.course_id;
    END IF;
    INSERT INTO public.knowledge_relations (id, course_id, source_item_id, target_item_id, relation_type, description, origin_lesson_id, origin_knowledge_item_id)
    VALUES (r.id, v_course_id, r.source_item_id, r.target_item_id, r.relation_type, r.description, r.origin_lesson_id, r.origin_knowledge_item_id);
  END LOOP;

  -- J. Paquetes de Estudio
  FOR r IN SELECT * FROM jsonb_to_recordset(snapshot->'study_packages') AS x(id VARCHAR(128), course_id VARCHAR(128), lesson_id VARCHAR(128), generator_version VARCHAR(64), provider VARCHAR(64), model TEXT, source_knowledge_fingerprint TEXT, status VARCHAR(32), generated_at TIMESTAMPTZ, updated_at TIMESTAMPTZ, error_message TEXT, guide_entries JSONB, activities JSONB, coverage JSONB, is_current BOOLEAN, version INTEGER) LOOP
    IF r.course_id <> v_course_id THEN
      RAISE EXCEPTION 'Paquete % pertenece a curso ajeno %', r.id, r.course_id;
    END IF;
    INSERT INTO public.study_packages (id, course_id, lesson_id, generator_version, provider, model, source_knowledge_fingerprint, status, generated_at, updated_at, error_message, guide_entries, activities, coverage, is_current, version)
    VALUES (r.id, v_course_id, r.lesson_id, r.generator_version, COALESCE(r.provider, 'openrouter'), r.model, r.source_knowledge_fingerprint, r.status, COALESCE(r.generated_at, NOW()), COALESCE(r.updated_at, NOW()), r.error_message, COALESCE(r.guide_entries, '[]'::jsonb), COALESCE(r.activities, '[]'::jsonb), COALESCE(r.coverage, '{}'::jsonb), COALESCE(r.is_current, TRUE), r.version);
  END LOOP;

  -- K. Estados de Entrega
  FOR r IN SELECT * FROM jsonb_to_recordset(snapshot->'study_package_delivery_states') AS x(course_id VARCHAR(128), lesson_id VARCHAR(128), package_id VARCHAR(128), sequence INTEGER, delivered_activity_ids JSONB, activity_exposure_count JSONB, knowledge_exposure_count JSONB, last_session_at TIMESTAMPTZ, updated_at TIMESTAMPTZ) LOOP
    IF r.course_id <> v_course_id THEN
      RAISE EXCEPTION 'Delivery state pertenece a curso ajeno %', r.course_id;
    END IF;
    INSERT INTO public.study_package_delivery_states (course_id, lesson_id, package_id, sequence, delivered_activity_ids, activity_exposure_count, knowledge_exposure_count, last_session_at, updated_at)
    VALUES (v_course_id, r.lesson_id, r.package_id, r.sequence, COALESCE(r.delivered_activity_ids, '[]'::jsonb), COALESCE(r.activity_exposure_count, '{}'::jsonb), COALESCE(r.knowledge_exposure_count, '{}'::jsonb), r.last_session_at, COALESCE(r.updated_at, NOW()));
  END LOOP;

  -- L. Sesiones de Estudio (Persistencia Histórica - Insertada antes de outcomes)
  FOR r IN SELECT * FROM jsonb_to_recordset(snapshot->'study_sessions') AS x(id VARCHAR(128), course_id VARCHAR(128), lesson_id VARCHAR(128), package_id VARCHAR(128), sequence INTEGER, activity_ids JSONB, selected_knowledge_item_ids JSONB, uncovered_knowledge_item_ids JSONB, created_at TIMESTAMPTZ) LOOP
    IF r.course_id <> v_course_id THEN
      RAISE EXCEPTION 'Sesión % pertenece a curso ajeno %', r.id, r.course_id;
    END IF;
    INSERT INTO public.study_sessions (id, course_id, lesson_id, package_id, sequence, activity_ids, selected_knowledge_item_ids, uncovered_knowledge_item_ids, created_at)
    VALUES (r.id, v_course_id, r.lesson_id, r.package_id, r.sequence, COALESCE(r.activity_ids, '[]'::jsonb), COALESCE(r.selected_knowledge_item_ids, '[]'::jsonb), COALESCE(r.uncovered_knowledge_item_ids, '[]'::jsonb), COALESCE(r.created_at, NOW()));
  END LOOP;

  -- M. Outcomes de Práctica (Resultados)
  FOR r IN SELECT * FROM jsonb_to_recordset(snapshot->'study_activity_outcomes') AS x(course_id VARCHAR(128), idempotency_key VARCHAR(256), lesson_id VARCHAR(128), package_id VARCHAR(128), session_id VARCHAR(128), activity_id VARCHAR(128), kind VARCHAR(64), lesson_knowledge_item_ids JSONB, score DOUBLE PRECISION, occurred_at TIMESTAMPTZ, status VARCHAR(64)) LOOP
    IF r.course_id <> v_course_id THEN
      RAISE EXCEPTION 'Outcome % pertenece a curso ajeno %', r.idempotency_key, r.course_id;
    END IF;
    INSERT INTO public.study_activity_outcomes (course_id, idempotency_key, lesson_id, package_id, session_id, activity_id, kind, lesson_knowledge_item_ids, score, occurred_at, status)
    VALUES (v_course_id, r.idempotency_key, r.lesson_id, r.package_id, r.session_id, r.activity_id, r.kind, COALESCE(r.lesson_knowledge_item_ids, '[]'::jsonb), r.score, r.occurred_at, r.status);
  END LOOP;

END;
$$;

-- Restricción de permisos y seguridad
REVOKE ALL ON FUNCTION private.import_course_snapshot_rpc(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.import_course_snapshot_rpc(JSONB) TO service_role;

