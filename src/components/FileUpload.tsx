'use client';

import { useCallback, useState, useRef } from 'react';
import { formatBytes } from '@/lib/utils';
import type { FileWithPath } from '@/types';

interface FileUploadProps {
  onFilesSelect: (files: FileWithPath[]) => void;
  disabled?: boolean;
}

export default function FileUpload({ onFilesSelect, disabled }: FileUploadProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<FileWithPath[]>([]);
  const [uploadMode, setUploadMode] = useState<'files' | 'folder'>('files');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const handleFiles = useCallback((files: FileWithPath[]) => {
    setSelectedFiles(files);
    onFilesSelect(files);
  }, [onFilesSelect]);

  const processFileList = useCallback((fileList: FileList, isFolder = false): FileWithPath[] => {
    const files: FileWithPath[] = [];
    for (let i = 0; i < fileList.length; i++) {
      const file = fileList[i] as FileWithPath;
      // Get the relative path from webkitRelativePath or use the file name
      const relativePath = (file as any).webkitRelativePath || file.name;
      file.relativePath = relativePath;
      files.push(file);
    }
    return files;
  }, []);

  const processDataTransferItems = useCallback(async (items: DataTransferItemList): Promise<FileWithPath[]> => {
    const files: FileWithPath[] = [];
    
    const traverseFileTree = async (item: FileSystemEntry, path = ''): Promise<void> => {
      if (item.isFile) {
        const fileEntry = item as FileSystemFileEntry;
        return new Promise((resolve) => {
          fileEntry.file((file) => {
            const fileWithPath = file as FileWithPath;
            fileWithPath.relativePath = path + file.name;
            files.push(fileWithPath);
            resolve();
          });
        });
      } else if (item.isDirectory) {
        const dirEntry = item as FileSystemDirectoryEntry;
        const dirReader = dirEntry.createReader();
        
        return new Promise((resolve) => {
          const readEntries = () => {
            dirReader.readEntries(async (entries) => {
              if (entries.length === 0) {
                resolve();
                return;
              }
              for (const entry of entries) {
                await traverseFileTree(entry, path + item.name + '/');
              }
              // Continue reading if there are more entries
              readEntries();
            });
          };
          readEntries();
        });
      }
    };
    
    const promises: Promise<void>[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'file') {
        const entry = item.webkitGetAsEntry();
        if (entry) {
          promises.push(traverseFileTree(entry));
        }
      }
    }
    
    await Promise.all(promises);
    return files;
  }, []);

  const handleDrop = useCallback(async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    
    if (disabled) return;
    
    // Check if we have items (for folder support)
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      const files = await processDataTransferItems(e.dataTransfer.items);
      if (files.length > 0) {
        handleFiles(files);
        return;
      }
    }
    
    // Fallback to files
    if (e.dataTransfer.files.length > 0) {
      const files = processFileList(e.dataTransfer.files);
      handleFiles(files);
    }
  }, [disabled, handleFiles, processDataTransferItems, processFileList]);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    if (!disabled) {
      setIsDragging(true);
    }
  }, [disabled]);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  const handleFileInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (fileList && fileList.length > 0) {
      const files = processFileList(fileList, uploadMode === 'folder');
      handleFiles(files);
    }
  }, [handleFiles, processFileList, uploadMode]);

  const handleSelectFiles = useCallback(() => {
    setUploadMode('files');
    fileInputRef.current?.click();
  }, []);

  const handleSelectFolder = useCallback(() => {
    setUploadMode('folder');
    folderInputRef.current?.click();
  }, []);

  const totalSize = selectedFiles.reduce((sum, file) => sum + file.size, 0);
  const folderName = selectedFiles.length > 0 && selectedFiles[0].relativePath?.includes('/')
    ? selectedFiles[0].relativePath.split('/')[0]
    : null;

  const clearSelection = useCallback(() => {
    setSelectedFiles([]);
    onFilesSelect([]);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (folderInputRef.current) folderInputRef.current.value = '';
  }, [onFilesSelect]);

  return (
    <div className="space-y-3">
      <div
        className={`
          relative border border-dashed rounded-lg p-8 text-center transition-colors duration-150
          ${isDragging ? 'border-neutral-400 bg-neutral-50' : 'border-neutral-300 hover:border-neutral-400'}
          ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
        `}
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
      >
        {/* Hidden file inputs */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          onChange={handleFileInputChange}
          disabled={disabled}
          className="hidden"
        />
        <input
          ref={folderInputRef}
          type="file"
          // @ts-expect-error - webkitdirectory and directory are not in the types
          webkitdirectory=""
          directory=""
          multiple
          onChange={handleFileInputChange}
          disabled={disabled}
          className="hidden"
        />
        
        <div className="space-y-2">
          {selectedFiles.length > 0 ? (
            <div className="animate-fade-in">
              {folderName ? (
                <div>
                  <p className="font-medium text-neutral-900">{folderName}</p>
                  <p className="text-sm text-neutral-500 mt-1">
                    {selectedFiles.length} files · {formatBytes(totalSize)}
                  </p>
                </div>
              ) : selectedFiles.length === 1 ? (
                <div>
                  <p className="font-medium text-neutral-900 truncate px-4">{selectedFiles[0].name}</p>
                  <p className="text-sm text-neutral-500 mt-1">{formatBytes(selectedFiles[0].size)}</p>
                </div>
              ) : (
                <div>
                  <p className="font-medium text-neutral-900">{selectedFiles.length} files</p>
                  <p className="text-sm text-neutral-500 mt-1">{formatBytes(totalSize)}</p>
                </div>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  clearSelection();
                }}
                className="mt-3 text-sm text-neutral-500 hover:text-neutral-700 transition-colors"
              >
                Change
              </button>
            </div>
          ) : (
            <div>
              <p className="text-neutral-600">Drop files or folder here</p>
              <p className="text-sm text-neutral-400 mt-1">or use buttons below</p>
            </div>
          )}
        </div>
      </div>

      {/* Selection buttons */}
      {selectedFiles.length === 0 && (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleSelectFiles}
            disabled={disabled}
            className="
              flex-1 py-2.5 px-4 btn-secondary rounded-lg
              text-sm font-medium
              disabled:opacity-50 disabled:cursor-not-allowed
              flex items-center justify-center gap-2
            "
          >
            Select Files
          </button>
          <button
            type="button"
            onClick={handleSelectFolder}
            disabled={disabled}
            className="
              flex-1 py-2.5 px-4 btn-secondary rounded-lg
              text-sm font-medium
              disabled:opacity-50 disabled:cursor-not-allowed
              flex items-center justify-center gap-2
            "
          >
            Select Folder
          </button>
        </div>
      )}

      {/* File list for multiple files */}
      {selectedFiles.length > 1 && (
        <div className="max-h-36 overflow-y-auto border border-neutral-200 rounded-lg divide-y divide-neutral-100">
          {selectedFiles.slice(0, 8).map((file, index) => (
            <div key={index} className="px-3 py-2 flex justify-between items-center text-sm">
              <span className="text-neutral-600 truncate flex-1 mr-3">
                {file.relativePath || file.name}
              </span>
              <span className="text-neutral-400 whitespace-nowrap text-xs tabular-nums">{formatBytes(file.size)}</span>
            </div>
          ))}
          {selectedFiles.length > 8 && (
            <div className="px-3 py-2 text-sm text-neutral-400 text-center">
              +{selectedFiles.length - 8} more
            </div>
          )}
        </div>
      )}
    </div>
  );
}
