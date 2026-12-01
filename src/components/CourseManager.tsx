import React, { useState, useMemo } from 'react';
import { Search, MoreVertical, Play, BookOpen, Clock, X } from 'lucide-react';
import { Course } from '../types';

interface CourseManagerProps {
  courses: Course[];
  selectedCourseId: string | null;
  onSelectCourse: (courseId: string) => void;
  onDeleteCourse: (courseId: string) => Promise<void>;
  onRenameCourse: (courseId: string, newTitle: string) => Promise<void>;
  continueLesson?: any | null;
  onContinueStudying?: (lesson: any) => void;
  activeModel?: string;
  onChangeModel?: (model: string) => void;
  onCreateCourse?: (title: string, description: string) => Promise<void>;
}

export const CourseManager: React.FC<CourseManagerProps> = ({
  courses,
  selectedCourseId,
  onSelectCourse,
  onDeleteCourse,
  onRenameCourse,
  continueLesson,
  onContinueStudying
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [deletingCourseId, setDeletingCourseId] = useState<string | null>(null);
  const [activeCourseMenuId, setActiveCourseMenuId] = useState<string | null>(null);
  const [editingCourseId, setEditingCourseId] = useState<string | null>(null);
  const [editCourseTitle, setEditCourseTitle] = useState('');

  const filteredCourses = useMemo(() => {
    if (!searchTerm.trim()) return courses;
    const query = searchTerm.toLowerCase();
    return courses.filter(course =>
      course.title.toLowerCase().includes(query) ||
      (course.description && course.description.toLowerCase().includes(query))
    );
  }, [courses, searchTerm]);

  const handleDelete = async (e: React.MouseEvent, course: Course) => {
    e.stopPropagation();
    setActiveCourseMenuId(null);
    if (!confirm(`¿Estás seguro de que deseas eliminar el curso "${course.title}" y todos sus contenidos (unidades, lecciones y materiales)?`)) {
      return;
    }
    setDeletingCourseId(course.id);
    try {
      await onDeleteCourse(course.id);
    } finally {
      setDeletingCourseId(null);
    }
  };

  const handleStartRename = (e: React.MouseEvent, course: Course) => {
    e.stopPropagation();
    setEditingCourseId(course.id);
    setEditCourseTitle(course.title);
    setActiveCourseMenuId(null);
  };

  const handleSaveRename = async (courseId: string) => {
    const trimmed = editCourseTitle.trim();
    if (trimmed) {
      const current = courses.find(c => c.id === courseId);
      if (current && trimmed !== current.title) {
        await onRenameCourse(courseId, trimmed);
      }
    }
    setEditingCourseId(null);
  };

  return (
    <div className="flex flex-col h-full space-y-4">
      {/* Botón Continuar Estudiando */}
      {continueLesson && onContinueStudying && (
        <div className="bg-gradient-to-r from-indigo-50 via-white to-violet-50 border border-indigo-200 rounded-2xl p-4 shadow-sm transition-all duration-300 hover:border-indigo-300">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-indigo-700 font-extrabold text-[10px] uppercase tracking-wider">
                <Play className="w-3 h-3 fill-indigo-700" />
                <span>Continuar estudiando</span>
              </div>
              <p className="text-slate-900 font-bold text-sm tracking-wide truncate mt-1" title={continueLesson.title}>
                {continueLesson.title}
              </p>
            </div>
            <button
              onClick={() => onContinueStudying(continueLesson)}
              className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-sm shadow-indigo-200 transition-all duration-200 hover:scale-105 shrink-0"
              title="Abrir esta lección para estudiar"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Estudiar</span>
            </button>
          </div>
        </div>
      )}

      {/* Contenedor de la Lista de Cursos */}
      <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-sm flex-1 flex flex-col min-h-[420px]">
        {/* Barra de búsqueda de cursos */}
        <div className="relative mb-3">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Buscar cursos..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-9 pr-8 py-2 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-indigo-500 transition-colors"
          />
          {searchTerm && (
            <button
              onClick={() => setSearchTerm('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800"
              title="Limpiar búsqueda"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center justify-between mb-2.5 px-1">
          <span className="text-[10px] uppercase font-extrabold tracking-wider text-slate-600">
            Mis Cursos ({courses.length})
          </span>
        </div>

        {/* Lista visible de Cursos */}
        <div className="flex-1 overflow-y-auto space-y-2.5 pr-1 max-h-[calc(100vh-380px)] min-h-[260px]">
          {courses.length === 0 ? (
            <div className="flex flex-col items-center justify-center p-6 text-center text-slate-500 space-y-2 my-auto">
              <BookOpen className="w-8 h-8 text-slate-400" />
              <p className="text-xs">No tienes cursos creados todavía.</p>
              <p className="text-[11px] text-slate-500">Haz clic en "Crear Curso" arriba para empezar.</p>
            </div>
          ) : filteredCourses.length === 0 ? (
            <div className="p-6 text-center text-slate-500 text-xs">
              No se encontraron cursos con "{searchTerm}".
            </div>
          ) : (
            filteredCourses.map((course) => {
              const isSelected = selectedCourseId === course.id;
              const isDeleting = deletingCourseId === course.id;

              return (
                <div
                  key={course.id}
                  onClick={() => onSelectCourse(course.id)}
                  className={`p-3 rounded-xl border cursor-pointer flex flex-col justify-between transition-all duration-200 ${
                    isSelected
                      ? 'bg-indigo-50/70 border-indigo-500 ring-2 ring-indigo-200 shadow-sm'
                      : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex justify-between items-start gap-2">
                    <div className="min-w-0 flex-1">
                      {editingCourseId === course.id ? (
                        <input
                          type="text"
                          value={editCourseTitle}
                          onChange={(e) => setEditCourseTitle(e.target.value)}
                          onClick={(e) => e.stopPropagation()}
                          onBlur={() => handleSaveRename(course.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSaveRename(course.id);
                            if (e.key === 'Escape') setEditingCourseId(null);
                          }}
                          className="bg-white border border-indigo-500 text-xs text-slate-900 rounded px-2 py-1 focus:outline-none w-full font-bold"
                          autoFocus
                        />
                      ) : (
                        <div className="flex items-center gap-2">
                          <h4 className={`font-bold text-xs tracking-wide truncate ${isSelected ? 'text-indigo-950' : 'text-slate-900'}`}>
                            {course.title}
                          </h4>
                          {isSelected && (
                            <span className="px-1.5 py-0.5 rounded-full bg-indigo-500 text-white font-extrabold text-[8px] tracking-wider uppercase shrink-0">
                              Activo
                            </span>
                          )}
                        </div>
                      )}

                      {course.description && (
                        <p className="text-slate-600 text-[11px] mt-1 line-clamp-2 leading-relaxed">
                          {course.description}
                        </p>
                      )}
                    </div>

                    {/* Menú de opciones de curso (⋯) */}
                    <div className="relative shrink-0">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveCourseMenuId(activeCourseMenuId === course.id ? null : course.id);
                        }}
                        className="p-1 hover:bg-slate-100 rounded-lg text-slate-500 hover:text-slate-800 transition-colors"
                        title="Opciones del curso"
                      >
                        <MoreVertical className="w-3.5 h-3.5" />
                      </button>

                      {activeCourseMenuId === course.id && (
                        <div className="absolute right-0 mt-1 w-28 bg-white border border-slate-200 rounded-lg shadow-lg z-50 py-1 text-xs">
                          <button
                            onClick={(e) => handleStartRename(e, course)}
                            className="w-full text-left px-3 py-1.5 hover:bg-slate-50 text-slate-700 transition-colors"
                          >
                            Renombrar
                          </button>
                          <button
                            onClick={(e) => handleDelete(e, course)}
                            disabled={isDeleting}
                            className="w-full text-left px-3 py-1.5 hover:bg-red-50 text-red-600 transition-colors"
                          >
                            Eliminar
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between mt-2 pt-2 border-t border-slate-200 text-[9px] text-slate-500">
                    <span className="flex items-center gap-1">
                      <Clock className="w-2.5 h-2.5" />
                      {new Date(course.createdAt).toLocaleDateString()}
                    </span>
                    <span className={`font-semibold ${isSelected ? 'text-indigo-700' : 'text-slate-500'}`}>
                      {isSelected ? 'Seleccionado' : 'Ver contenido →'}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
