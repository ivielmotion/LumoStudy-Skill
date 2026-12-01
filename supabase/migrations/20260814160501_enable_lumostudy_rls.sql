-- 20260814160501_enable_lumostudy_rls.sql
-- Habilitación de RLS, Creación de Funciones de Seguridad de Miembros y Políticas de Acceso

-- 1. Crear Esquema Privado y Funciones de Seguridad Seguras (Security Definer, Stable)
CREATE SCHEMA IF NOT EXISTS private;
GRANT USAGE ON SCHEMA private TO authenticated;

CREATE OR REPLACE FUNCTION private.is_course_member(p_course_id VARCHAR)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
BEGIN
    RETURN EXISTS (
        SELECT 1 
        FROM public.course_members 
        WHERE course_members.course_id = p_course_id 
          AND course_members.user_id = auth.uid()
    );
END;
$$;

REVOKE ALL ON FUNCTION private.is_course_member(VARCHAR) FROM public;
GRANT EXECUTE ON FUNCTION private.is_course_member(VARCHAR) TO authenticated;

CREATE OR REPLACE FUNCTION private.is_course_role(p_course_id VARCHAR, p_roles VARCHAR[])
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
BEGIN
    RETURN EXISTS (
        SELECT 1 
        FROM public.course_members 
        WHERE course_members.course_id = p_course_id 
          AND course_members.user_id = auth.uid()
          AND course_members.role = ANY(p_roles)
    );
END;
$$;

REVOKE ALL ON FUNCTION private.is_course_role(VARCHAR, VARCHAR[]) FROM public;
GRANT EXECUTE ON FUNCTION private.is_course_role(VARCHAR, VARCHAR[]) TO authenticated;


-- 2. Habilitar RLS en todas las tablas
ALTER TABLE courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE course_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE units ENABLE ROW LEVEL SECURITY;
ALTER TABLE lessons ENABLE ROW LEVEL SECURITY;
ALTER TABLE source_materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE source_fragments ENABLE ROW LEVEL SECURITY;
ALTER TABLE lesson_knowledge_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE course_knowledge_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE course_knowledge_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_relations ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_package_delivery_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_activity_outcomes ENABLE ROW LEVEL SECURITY;


-- 3. Políticas de Acceso para Cursos
CREATE POLICY "Select courses" ON courses 
    FOR SELECT TO authenticated USING (private.is_course_member(id));

CREATE POLICY "Mutate courses" ON courses 
    FOR ALL TO authenticated USING (private.is_course_role(id, ARRAY['admin', 'tutor']));


-- 4. Políticas de Acceso para Miembros de Curso (Sin recursión infinita RLS)
CREATE POLICY "Select membership" ON course_members 
    FOR SELECT TO authenticated USING (user_id = auth.uid() OR private.is_course_member(course_id));

CREATE POLICY "Mutate membership" ON course_members 
    FOR ALL TO authenticated 
    USING (private.is_course_role(course_id, ARRAY['admin', 'tutor'])) 
    WITH CHECK (private.is_course_role(course_id, ARRAY['admin', 'tutor']));


-- 5. Políticas de Acceso para Unidades
CREATE POLICY "Select units" ON units 
    FOR SELECT TO authenticated USING (private.is_course_member(course_id));

CREATE POLICY "Mutate units" ON units 
    FOR ALL TO authenticated 
    USING (private.is_course_member(course_id)) 
    WITH CHECK (private.is_course_member(course_id));


-- 6. Políticas de Acceso para Lecciones
CREATE POLICY "Select lessons" ON lessons 
    FOR SELECT TO authenticated USING (private.is_course_member(course_id));

CREATE POLICY "Mutate lessons" ON lessons 
    FOR ALL TO authenticated 
    USING (private.is_course_member(course_id)) 
    WITH CHECK (private.is_course_member(course_id));


-- 7. Políticas de Acceso para Materiales Fuente
CREATE POLICY "Select materials" ON source_materials 
    FOR SELECT TO authenticated USING (private.is_course_member(course_id));

CREATE POLICY "Mutate materials" ON source_materials 
    FOR ALL TO authenticated 
    USING (private.is_course_member(course_id)) 
    WITH CHECK (private.is_course_member(course_id));


-- 8. Políticas de Acceso para Fragmentos Fuente (derivado de la lección del fragmento)
CREATE POLICY "Select fragments" ON source_fragments 
    FOR SELECT TO authenticated USING (
        EXISTS (
            SELECT 1 FROM public.lessons
            WHERE lessons.id = source_fragments.lesson_id
              AND private.is_course_member(lessons.course_id)
        )
    );

CREATE POLICY "Mutate fragments" ON source_fragments 
    FOR ALL TO authenticated 
    USING (
        EXISTS (
            SELECT 1 FROM public.lessons
            WHERE lessons.id = source_fragments.lesson_id
              AND private.is_course_member(lessons.course_id)
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.lessons
            WHERE lessons.id = source_fragments.lesson_id
              AND private.is_course_member(lessons.course_id)
        )
    );


-- 9. Políticas de Acceso para Conceptos Locales de Lección
CREATE POLICY "Select lesson knowledge items" ON lesson_knowledge_items 
    FOR SELECT TO authenticated USING (private.is_course_member(course_id));

CREATE POLICY "Mutate lesson knowledge items" ON lesson_knowledge_items 
    FOR ALL TO authenticated 
    USING (private.is_course_member(course_id)) 
    WITH CHECK (private.is_course_member(course_id));


-- 10. Políticas de Acceso para Conceptos del Curso
CREATE POLICY "Select course knowledge items" ON course_knowledge_items 
    FOR SELECT TO authenticated USING (private.is_course_member(course_id));

CREATE POLICY "Mutate course knowledge items" ON course_knowledge_items 
    FOR ALL TO authenticated 
    USING (private.is_course_member(course_id)) 
    WITH CHECK (private.is_course_member(course_id));


-- 11. Políticas de Acceso para Evidencias
CREATE POLICY "Select evidence" ON course_knowledge_evidence 
    FOR SELECT TO authenticated USING (private.is_course_member(course_id));

CREATE POLICY "Mutate evidence" ON course_knowledge_evidence 
    FOR ALL TO authenticated 
    USING (private.is_course_member(course_id)) 
    WITH CHECK (private.is_course_member(course_id));


-- 12. Políticas de Acceso para Relaciones
CREATE POLICY "Select relations" ON knowledge_relations 
    FOR SELECT TO authenticated USING (private.is_course_member(course_id));

CREATE POLICY "Mutate relations" ON knowledge_relations 
    FOR ALL TO authenticated 
    USING (private.is_course_member(course_id)) 
    WITH CHECK (private.is_course_member(course_id));


-- 13. Políticas de Acceso para Paquetes de Estudio
CREATE POLICY "Select study packages" ON study_packages 
    FOR SELECT TO authenticated USING (private.is_course_member(course_id));

CREATE POLICY "Mutate study packages" ON study_packages 
    FOR ALL TO authenticated 
    USING (private.is_course_member(course_id)) 
    WITH CHECK (private.is_course_member(course_id));


-- 14. Políticas de Acceso para Estados de Entrega
CREATE POLICY "Select delivery states" ON study_package_delivery_states 
    FOR SELECT TO authenticated USING (private.is_course_member(course_id));

CREATE POLICY "Mutate delivery states" ON study_package_delivery_states 
    FOR ALL TO authenticated 
    USING (private.is_course_member(course_id)) 
    WITH CHECK (private.is_course_member(course_id));


-- 15. Políticas de Acceso para Sesiones de Estudio
CREATE POLICY "Select study sessions" ON study_sessions 
    FOR SELECT TO authenticated USING (private.is_course_member(course_id));

CREATE POLICY "Mutate study sessions" ON study_sessions 
    FOR ALL TO authenticated 
    USING (private.is_course_member(course_id)) 
    WITH CHECK (private.is_course_member(course_id));


-- 16. Políticas de Acceso para Outcomes
CREATE POLICY "Select outcomes" ON study_activity_outcomes 
    FOR SELECT TO authenticated USING (private.is_course_member(course_id));

CREATE POLICY "Mutate outcomes" ON study_activity_outcomes 
    FOR ALL TO authenticated 
    USING (private.is_course_member(course_id)) 
    WITH CHECK (private.is_course_member(course_id));


-- 17. Configuración de Supabase Storage (Bucket course-materials)
-- Asegurar que el bucket privado exista en la tabla buckets de storage
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'course-materials', 
    'course-materials', 
    FALSE, 
    52428800, -- 50 MB límite por archivo
    ARRAY['application/pdf', 'text/plain']
)
ON CONFLICT (id) DO UPDATE SET public = FALSE;

-- Políticas de lectura, subida y eliminación en storage.objects
CREATE POLICY "Select storage objects" ON storage.objects 
    FOR SELECT TO authenticated USING (
        bucket_id = 'course-materials'
        AND private.is_course_member((storage.foldername(name))[1])
    );

CREATE POLICY "Insert storage objects" ON storage.objects 
    FOR INSERT TO authenticated WITH CHECK (
        bucket_id = 'course-materials'
        AND private.is_course_member((storage.foldername(name))[1])
    );

CREATE POLICY "Update storage objects" ON storage.objects 
    FOR UPDATE TO authenticated 
    USING (
        bucket_id = 'course-materials'
        AND private.is_course_member((storage.foldername(name))[1])
    )
    WITH CHECK (
        bucket_id = 'course-materials'
        AND private.is_course_member((storage.foldername(name))[1])
    );

CREATE POLICY "Delete storage objects" ON storage.objects 
    FOR DELETE TO authenticated USING (
        bucket_id = 'course-materials'
        AND private.is_course_member((storage.foldername(name))[1])
    );
